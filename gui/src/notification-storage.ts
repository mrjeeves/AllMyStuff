import { pageSize, redact, type HistoryItem } from "./notifications";

// One database per local device. The primary key is an increasing local
// timestamp, independent of sender clocks, message IDs and approval sessions.
export function openHistory(device: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("ams.notifications.v1." + device, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("history", { keyPath: "id" });
      store.createIndex("read", "read");
      store.createIndex("conversation", ["thread", "read"]);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
}

export type HistoryChange =
  | { action: "add"; item: HistoryItem }
  | { action: "updateCount"; id:number; title:string }
  | { action: "remove" | "read" | "retire"; id: number }
  | { action: "fleet"; lookup: (item:HistoryItem) => "read"|"clear"|undefined }
  | { action: "thread"; thread: string }
  | { action: "receipts"; ids: number[] }
  | { action: "trim" | "clear" | "clearRead" | "readAll" | "redact" | "resetApps" };

// Use the unread conversation index, independently of the visible history page.
export function chatAlerts(db: IDBDatabase, threads: Iterable<string>): Promise<HistoryItem[]> {
  return new Promise((resolve,reject)=>{
    const tx = db.transaction("history","readonly");
    const index = tx.objectStore("history").index("conversation");
    const rows: HistoryItem[]=[];
    for(const thread of threads) {
      const batch=index.getAll([thread,0]);
      batch.onsuccess=()=>{ for(const row of batch.result)rows.push(row); };
    }
    tx.oncomplete=()=>resolve(rows);
    tx.onabort=()=>reject(tx.error);
  });
}

function trim(store: IDBObjectStore, limit: number) {
  const size = store.count();
  size.onsuccess = () => {
    if (size.result <= limit) return;
    const oldest = store.openKeyCursor();
    let skip = size.result - limit - 1;
    oldest.onsuccess = () => {
      const cursor = oldest.result;
      if (!cursor) return;
      if (skip) { cursor.advance(skip); skip = 0; }
      else store.delete(IDBKeyRange.upperBound(cursor.key));
    };
  };
}

// Only read the affected rows. In particular, a banner never rewrites
// the archive. Insertion and retention run in a single transaction.
export function changeHistory(db: IDBDatabase, change: HistoryChange, limit: number) {
  return new Promise<HistoryItem[]>((resolve, reject) => {
    const affected:HistoryItem[]=[];
    const tx = db.transaction("history", "readwrite");
    tx.oncomplete = () => resolve(affected);
    tx.onabort = () => reject(tx.error);
    const store = tx.objectStore("history");
    switch (change.action) {
      case "add": store.add(change.item); trim(store, limit); return;
      case "trim": trim(store, limit); return;
      case "retire": store.delete(change.id); return;
      case "updateCount": {
        // Never recreate a dismissed alert or mark a smaller group unread.
        const row=store.get(change.id);
        row.onsuccess=()=>{
          const item:HistoryItem|undefined=row.result;
          if (item?.appEvent==="updates") store.put({...item,title:change.title});
        };
        return;
      }
      case "receipts":
        for(const id of change.ids) {
          const request=store.get(id);
          request.onsuccess=()=>{
            const item:HistoryItem|undefined=request.result;
            if(item?.kind==="chat" && !item.read) { affected.push(item); store.put({...item,read:1}); }
          };
        }
        return;
    }
    const rows = change.action === "read" || change.action === "remove" ? store.openCursor(change.id)
      : change.action === "thread" ? store.index("conversation").openCursor([change.thread, 0])
      : change.action === "fleet" || change.action === "clear" || change.action === "redact" || change.action === "resetApps" ? store.openCursor()
      : store.index("read").openCursor(change.action === "clearRead" ? 1 : 0);
    rows.onsuccess = () => {
      const cursor = rows.result;
      if (!cursor) return;
      const item: HistoryItem = cursor.value;
      if (change.action === "resetApps") {
        // Transfers and permission prompts belong to the previous AMS session.
        if (item.kind==="app") {
          if (item.bannerId!=null) affected.push(item);
          cursor.delete();
        }
      } else if (change.action === "fleet") {
        const action=change.lookup(item);
        if (action==="clear" || (action==="read" && !item.read)) {
          affected.push(item);
          if (action==="clear") cursor.delete();
          else cursor.update({...item,read:1});
        }
      } else if (change.action === "clearRead" || change.action === "clear" || change.action === "remove") {
        affected.push(item);
        cursor.delete();
      }
      else if (change.action === "redact") {
        const hidden = redact(item);
        if (hidden !== item) cursor.update(hidden);
      } else if (!item.read) {
        affected.push(item);
        cursor.update({ ...item, read: 1 });
      }
      cursor.continue();
    };
  });
}

export type HistoryPage = { total: number; unread: number; page: number; rows: HistoryItem[]; recent: HistoryItem[] };
export function readHistory(db: IDBDatabase, requested: number): Promise<HistoryPage> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction("history");
    const store = tx.objectStore("history");
    const total = store.count();
    const unread = store.index("read").count(0);
    const rows: HistoryItem[] = [], recent: HistoryItem[] = [];
    let page = 0;
    total.onsuccess = () => {
      page = Math.max(0, Math.min(requested, Math.ceil(total.result / pageSize) - 1));
      const cursor = store.openCursor(null, "prev");
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        if (recent.length < 5) {
          recent.push(entry.value);
          if (page > 0) {
            if (recent.length < 5) entry.continue();
            else entry.advance(page * pageSize - 4);
            return;
          }
        }
        rows.push(entry.value);
        if (rows.length < pageSize) entry.continue();
      };
    };
    tx.oncomplete = () => resolve({ page, total: total.result, unread: unread.result, rows, recent });
    tx.onabort = () => reject(tx.error);
  });
}
