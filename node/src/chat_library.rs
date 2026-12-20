//! Conversation archive. Page on the local cursor without loading years of
//! message bodies and inline previews into the desktop webview.
use super::*;

pub(super) fn presentation(v: &mut Value) {
    if let Some(obj) = v.as_object_mut() {
        obj.remove("signature");
    }
    if let Some(policy) = v.get_mut("group").and_then(|g| g.get_mut("policy")) {
        *policy = json!({"rev":policy["rev"]});
    }
}

pub(super) fn page(db: &Connection, b: &Book, args: &Value) -> anyhow::Result<Value> {
    let thread = args["thread"].as_str().unwrap_or_default();
    anyhow::ensure!(
        b.archive_allowed(thread) || group_of(db, &b.space, thread)?.is_some(),
        "Conversation unavailable"
    );
    // A gallery can open on an old message. Seek either way from it without
    // reading every newer thumbnail first. Only fixed SQL fragments vary.
    let (cursor, comparison, order) = match args["after"].as_i64() {
        Some(after) => (after, ">", "ASC"),
        None => (args["before"].as_i64().unwrap_or(i64::MAX), "<", "DESC"),
    };
    let filter=match args["tab"].as_str(){
        Some("Media")=>"json_extract(body,'$.attachment.preview') IS NOT NULL OR
            EXISTS(SELECT 1 FROM json_each('[\"png\",\"jpeg\",\"jpg\",\"gif\",\"webp\",\"bmp\",\"avif\",\"heic\",\"heif\"]') WHERE lower(json_extract(lines.body,'$.attachment.name')) LIKE '%.'||value) OR
            EXISTS(SELECT 1 FROM json_each(?4) WHERE lower(json_extract(lines.body,'$.attachment.name')) LIKE '%.'||key)",
        Some("Files")=>"json_extract(body,'$.attachment') IS NOT NULL",
        Some("Links")=>"json_extract(body,'$.text') LIKE '%https://%' OR json_extract(body,'$.text') LIKE '%http://%'",
        Some("Resources")=>"json_extract(body,'$.card') IS NOT NULL",
        Some("Saved")=>"EXISTS(SELECT 1 FROM chat_changes c WHERE c.space=?1 AND c.thread=?2 AND c.target=lines.id AND c.kind='bookmark' AND json_extract(c.body,'$.line.text')='1')",
        _=>anyhow::bail!("Choose a Chat collection")
    };
    // Only the fixed clauses above are interpolated. User input is bound.
    let mut q=db.prepare(&format!("SELECT rowid,body FROM lines WHERE space=?1 AND thread=?2 AND rowid{comparison}?3
        AND json_extract(body,'$.withdrawn') IS NULL AND ({filter})
        AND NOT EXISTS(SELECT 1 FROM chat_changes c WHERE c.space=?1 AND c.thread=?2 AND c.target=lines.id AND c.kind='delete')
        ORDER BY rowid {order}"))?;
    let mut rows = if args["tab"] == "Media" {
        q.query(params![
            b.space,
            thread,
            cursor,
            crate::files::CHAT_VIDEO_TYPES
        ])?
    } else {
        q.query(params![b.space, thread, cursor])?
    };
    let mut items = Vec::new();
    while let Some(row) = rows.next()? {
        let line: Line = serde_json::from_str(&row.get::<_, String>(1)?)?;
        if line.attachment.is_some() && attachments::removed(db, &b.space, &line)? {
            continue;
        }
        let mut v = json!(line);
        presentation(&mut v);
        v["seq"] = json!(row.get::<_, i64>(0)?);
        items.push(v);
        if items.len() == 36 {
            break;
        }
    }
    Ok(Value::Array(items))
}

#[cfg(test)]
mod tests {
    use super::super::tests::{book, database, line};
    use super::*;

    #[test]
    fn media_includes_video_types_without_embedded_previews() -> anyhow::Result<()> {
        let mut db = database();
        let b = book("a", &[("b", "fleet:ab")]);
        for (i, name) in [(1, "Clip.MKV"), (2, "Camera.3gp"), (3, "Info.mkv.txt")] {
            let mut m = line(i, "b");
            m.attachment = Some(serde_json::from_value(json!({
                "name":name, "size":42, "sha256":"a".repeat(64)
            }))?);
            store(&mut db, &b, &m, "b")?;
        }
        let query = json!({"thread":"fleet:ab","tab":"Media"});
        let media = page(&db, &b, &query)?;
        assert_eq!(media.as_array().unwrap().len(), 2);
        assert_eq!(media[0]["attachment"]["name"], "Camera.3gp");
        assert_eq!(media[1]["attachment"]["name"], "Clip.MKV");
        let newer = page(
            &db,
            &b,
            &json!({"thread":"fleet:ab","tab":"Media","after":1}),
        )?;
        assert_eq!(newer, json!([media[0]]));
        let older = page(
            &db,
            &b,
            &json!({"thread":"fleet:ab","tab":"Media","before":2}),
        )?;
        assert_eq!(older, json!([media[1]]));
        Ok(())
    }

    #[test]
    fn collections_page_past_the_recent_window_without_exporting_keys() -> anyhow::Result<()> {
        let mut db = database();
        let b = book("a", &[("b", "fleet:ab")]);
        for i in 1..110 {
            let mut m = line(i, "b");
            if i <= 37 {
                m.text = "https://example.org".into();
            }
            m.signature = "private implementation detail".into();
            store(&mut db, &b, &m, "b")?;
        }
        let mut query = json!({"thread":"fleet:ab","tab":"Links"});
        let first = page(&db, &b, &query)?;
        assert_eq!(first.as_array().unwrap().len(), 36);
        assert!(first[0].get("signature").is_none());
        query["before"] = first[35]["seq"].clone();
        assert_eq!(page(&db, &b, &query)?[0]["seq"], 1);
        for tab in ["Media", "Files", "Saved", "Resources"] {
            query["tab"] = json!(tab);
            assert_eq!(page(&db, &b, &query)?, json!([]));
        }
        Ok(())
    }
}
