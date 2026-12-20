//! Hub recommendations only. Observers return one peer's direct observations.
//! Neither received summaries nor local runtime enter the placement database.
use super::{
    profile_from, unix_millis, Aggregate, ServiceProfile, ServiceProfiles, BUCKET_MS,
    RETAIN_BUCKETS,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::params;

const HOURS: usize = RETAIN_BUCKETS as usize;
const TICK_MS: i64 = 15_000;
const PER_HOUR: u8 = (BUCKET_MS / TICK_MS) as u8;
pub(crate) const SAMPLE_SECONDS: u64 = 300;
const SLOT_MS: i64 = SAMPLE_SECONDS as i64 * 1000;

// Three bytes per UTC hour: observed and available 15-second units, and
// disconnect count. Omit empty leading hours. At most 672 base64 characters.
pub(crate) struct Report {
    last: i64,
    hours: Vec<[u8; 3]>,
}

impl Report {
    pub(crate) fn decode(last: i64, data: &str) -> Option<Self> {
        if data.len() > HOURS * 4 || last < 0 {
            return None;
        }
        let bytes = STANDARD.decode(data).ok()?;
        let (hours, tail) = bytes.as_chunks::<3>();
        if !tail.is_empty()
            || hours
                .iter()
                .any(|[seen, up, _]| *seen > PER_HOUR || up > seen)
        {
            return None;
        }
        Some(Self {
            last,
            hours: hours.to_vec(),
        })
    }
}

impl ServiceProfiles {
    pub(crate) fn availability_report(&self, peer: &str) -> rusqlite::Result<(i64, String)> {
        self.report_at(peer, unix_millis())
    }

    fn report_at(&self, peer: &str, now: i64) -> rusqlite::Result<(i64, String)> {
        let last = now.div_euclid(BUCKET_MS);
        let first = last + 1 - RETAIN_BUCKETS;
        let mut hours = [[0i64; 3]; HOURS];
        let live = self.live.lock().get(peer).copied();
        {
            let db = self.connection.lock();
            let mut statement = db.prepare(
                "SELECT bucket, observed_ms, online_ms, disconnects FROM peer_service_buckets
                 WHERE peer = ?1 AND bucket BETWEEN ?2 AND ?3",
            )?;
            let mut rows = statement.query(params![peer, first, last])?;
            while let Some(row) = rows.next()? {
                let index = (row.get::<_, i64>(0)? - first) as usize;
                hours[index] = [row.get(1)?, row.get(2)?, row.get(3)?];
            }
        }
        if let Some(live) = live {
            for (index, h) in hours.iter_mut().enumerate() {
                let start = (first + index as i64) * BUCKET_MS;
                let elapsed = (now.min(start + BUCKET_MS) - start.max(live.since_ms)).max(0);
                h[0] += elapsed;
                if live.online {
                    h[1] += elapsed;
                }
            }
        }
        let ticks = |ms: i64| ((ms.clamp(0, BUCKET_MS) + TICK_MS / 2) / TICK_MS) as u8;
        let mut bytes = Vec::new();
        for [observed, online, drops] in hours {
            if !bytes.is_empty() || observed > 0 || drops > 0 {
                bytes.extend([
                    ticks(observed),
                    ticks(online.min(observed)),
                    drops.clamp(0, 255) as u8,
                ]);
            }
        }
        Ok((last, STANDARD.encode(bytes)))
    }

    // Five-minute point samples give a fallback even in a mixed-version fleet.
    // Keep one old anchor so a long shutdown can't restart the week at 100%.
    pub(crate) fn sample_runtime(&self) -> rusqlite::Result<()> {
        self.sample_runtime_at(unix_millis())
    }

    fn sample_runtime_at(&self, now: i64) -> rusqlite::Result<()> {
        let slot = now.div_euclid(SLOT_MS);
        let db = self.connection.lock();
        db.execute(
            "INSERT OR IGNORE INTO node_runtime(slot, first_ms) VALUES (?1, ?2)",
            params![slot, now],
        )?;
        db.execute("DELETE FROM node_runtime WHERE slot < ?1 AND slot > (SELECT MIN(slot) FROM node_runtime)",
            [slot - RETAIN_BUCKETS * BUCKET_MS / SLOT_MS])?;
        Ok(())
    }

    pub(crate) fn local_runtime(&self, me: &str) -> Option<ServiceProfile> {
        self.runtime_at(me, unix_millis()).ok().flatten()
    }

    fn runtime_at(&self, me: &str, now: i64) -> rusqlite::Result<Option<ServiceProfile>> {
        let start = now - RETAIN_BUCKETS * BUCKET_MS;
        let current = now.div_euclid(SLOT_MS);
        let (first, samples): (Option<i64>, i64) = self.connection.lock().query_row(
            "SELECT MIN(first_ms), COUNT(CASE WHEN slot >= ?1 AND slot < ?2 THEN 1 END)
             FROM node_runtime WHERE first_ms <= ?3",
            params![start.div_euclid(SLOT_MS), current, now],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let Some(first) = first else {
            return Ok(None);
        };
        let duration = now - first.max(start);
        if duration <= 0 {
            return Ok(None);
        }
        // The current slot is still in progress. Reading before its tick
        // must never make an uninterrupted session appear to have gone down.
        let slots = current - first.max(start).div_euclid(SLOT_MS);
        let active = if slots == 0 {
            duration
        } else {
            duration * samples / slots
        };
        Ok(Some(profile_from(
            me.into(),
            Some(true),
            Aggregate {
                observed_ms: duration as u64,
                online_ms: active as u64,
                ..Default::default()
            },
        )))
    }
}

pub(crate) fn pool<'a>(
    me: &str,
    reports: impl Iterator<Item = &'a Report>,
) -> Option<(ServiceProfile, Vec<i64>, usize)> {
    pool_at(me, reports, unix_millis())
}

fn pool_at<'a>(
    me: &str,
    reports: impl Iterator<Item = &'a Report>,
    now: i64,
) -> Option<(ServiceProfile, Vec<i64>, usize)> {
    let last = now.div_euclid(BUCKET_MS);
    let first = last + 1 - RETAIN_BUCKETS;
    // Sum evidence for the rate, but use the longest coverage in each hour
    // for its weight. This is conservative for disjoint partial hours.
    let mut hours = [[0u64; 4]; HOURS];
    let mut observers = 0;
    for report in reports {
        let mut contributes = false;
        for (age, h) in report.hours.iter().rev().enumerate() {
            let hour = report.last - age as i64;
            if !(first..=last).contains(&hour) || h[0] == 0 {
                continue;
            }
            let [observed, online, coverage, drops] = &mut hours[(hour - first) as usize];
            *observed += h[0] as u64;
            *online += h[1] as u64;
            *coverage = (*coverage).max(h[0] as u64 * TICK_MS as u64);
            *drops = (*drops).max(h[2] as u64);
            contributes = true;
        }
        observers += usize::from(contributes);
    }
    let mut total = Aggregate::default();
    let mut lost = Vec::new();
    for (index, [observed, online, coverage, drops]) in hours.into_iter().enumerate() {
        if observed == 0 {
            continue;
        }
        let hour = first + index as i64;
        let elapsed = coverage.min((now - hour * BUCKET_MS) as u64);
        total.observed_ms += elapsed;
        total.online_ms += elapsed * online / observed;
        total.disconnects += drops;
        if drops > 0 {
            lost.push(hour);
        }
    }
    (total.observed_ms > 0).then(|| (profile_from(me.into(), Some(true), total), lost, observers))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn report(store: &ServiceProfiles, now: i64) -> Report {
        let (last, encoded) = store.report_at("self", now).unwrap();
        Report::decode(last, &encoded).unwrap()
    }

    #[test]
    fn two_observers_combine_distinct_and_overlapping_hours_without_double_counting() {
        let hour = BUCKET_MS;
        let a = ServiceProfiles::memory();
        let b = ServiceProfiles::memory();
        a.note_state_at("self", true, 0);
        a.note_state_at("self", false, hour + hour / 2);
        a.end_observation_at("self", 2 * hour); // deliberate prune
        b.note_state_at("self", true, hour);
        b.note_state_at("self", false, hour + hour / 2);
        b.note_state_at("self", true, 2 * hour);
        let a = report(&a, 2 * hour);
        let b = report(&b, 3 * hour);
        let (profile, lost, count) = pool_at("self", [&a, &b].into_iter(), 3 * hour).unwrap();
        assert_eq!(count, 2);
        assert_eq!(profile.observed_hours, 3.);
        assert_eq!(profile.availability, 2.5 / 3.);
        assert_eq!(profile.disconnects, 1);
        assert_eq!(lost, [1]);
    }

    #[test]
    fn weight_partial_observers_by_time_and_ignore_unobserved_hours() {
        let full = Report {
            last: 1,
            hours: vec![[240, 240, 0]],
        };
        let brief = Report {
            last: 1,
            hours: vec![[60, 0, 1]],
        };
        let empty = Report {
            last: 1,
            hours: vec![],
        };
        let (p, _, count) =
            pool_at("self", [&full, &brief, &empty].into_iter(), 2 * BUCKET_MS).unwrap();
        assert_eq!((p.availability, p.observed_hours, count), (0.8, 1., 2));
        assert!(pool_at(
            "self",
            [&full].into_iter(),
            (RETAIN_BUCKETS + 1) * BUCKET_MS
        )
        .is_none());
        assert!(pool_at("self", [&full].into_iter(), 0).is_none());
    }

    #[test]
    fn bounded_report_only_exposes_the_requester_and_includes_live_time() {
        let store = ServiceProfiles::memory();
        store.note_state_at("other", true, 0);
        let now = (RETAIN_BUCKETS + 10) * BUCKET_MS + BUCKET_MS / 2;
        assert!(report(&store, now).hours.is_empty());
        store.note_state_at("self", true, 0);
        let (last, data) = store.report_at("self", now).unwrap();
        assert_eq!(data.len(), 672);
        let report = Report::decode(last, &data).unwrap();
        let (p, _, _) = pool_at("self", [&report].into_iter(), now).unwrap();
        assert_eq!(p.observed_hours, 167.5);
        assert_eq!(p.availability, 1.);
        assert_eq!(store.snapshot_at(now)[0].observed_hours, 167.5);
        assert!(Report::decode(last, &format!("{data}AAAA")).is_none());
        for invalid in [vec![241, 0, 0], vec![1, 2, 0], vec![1]] {
            assert!(Report::decode(last, &STANDARD.encode(invalid)).is_none());
        }
    }

    #[test]
    fn runtime_is_local_only_and_counts_missed_samples_across_restarts() {
        let store = ServiceProfiles::memory();
        assert!(store.runtime_at("self", SLOT_MS).unwrap().is_none());
        store.sample_runtime_at(0).unwrap();
        store.sample_runtime_at(1).unwrap();
        store.sample_runtime_at(SLOT_MS).unwrap();
        assert_eq!(
            store
                .runtime_at("self", 2 * SLOT_MS)
                .unwrap()
                .unwrap()
                .availability,
            1.
        );
        store.sample_runtime_at(4 * SLOT_MS).unwrap();
        let runtime = store.runtime_at("self", 4 * SLOT_MS).unwrap().unwrap();
        assert_eq!(runtime.availability, 0.5);
        assert!(report(&store, 4 * SLOT_MS).hours.is_empty());
        assert!(store.snapshot_at(4 * SLOT_MS).is_empty());
        let later = 2 * RETAIN_BUCKETS * BUCKET_MS;
        store.sample_runtime_at(later).unwrap();
        let runtime = store.runtime_at("self", later).unwrap().unwrap();
        assert_eq!(runtime.observed_hours, 168.);
        assert_eq!(runtime.availability, 0.);
    }
}
