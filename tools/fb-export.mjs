/**
 * Exports every Firestore document (all collections + subcollections) and every
 * Firebase Auth user to migration/export/ as JSON.
 *
 * Read-only: it never writes to Firebase.
 *   node tools/fb-export.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

const SA = "./.freebuff/sohaib-chatbox-20260910-firebase-adminsdk-fbsvc-301dc67ccc.json";
const OUT = "migration/export";
mkdirSync(OUT, { recursive: true });

initializeApp({ credential: cert(JSON.parse(readFileSync(SA, "utf8"))) });
const db = getFirestore();

/** Firestore Timestamp -> ISO, recursively. */
function plain(value) {
  if (value == null) return value;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value === "object") {
    if (typeof value.latitude === "number" && typeof value.longitude === "number") {
      return { lat: value.latitude, lng: value.longitude };
    }
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = plain(v);
    return out;
  }
  return value;
}

/** path -> document data, flattened so subcollections keep their full path. */
const docs = {};

async function walk(collectionRef) {
  const snap = await collectionRef.get();
  for (const doc of snap.docs) {
    // ref.path carries the whole chain (groups/<id>/messages/<id>), so
    // subcollection names are preserved instead of being dropped.
    docs[doc.ref.path] = plain(doc.data());
    // Only these parents ever hold subcollections in ChatBox; skipping the
    // rest keeps the export to a couple of API calls instead of ~300.
    if (!/^(users|groups|chats)$/.test(doc.ref.parent.id)) continue;
    const subs = await doc.ref.listCollections();
    for (const sub of subs) await walk(sub);
  }
  return snap.size;
}

const top = await db.listCollections();
const counts = {};
for (const col of top) counts[col.id] = await walk(col);

writeFileSync(`${OUT}/firestore.json`, JSON.stringify({ exportedAt: new Date().toISOString(), docs }, null, 0));

const authUsers = [];
let pageToken;
do {
  const page = await getAuth().listUsers(1000, pageToken);
  for (const u of page.users) {
    authUsers.push({
      uid: u.uid,
      email: u.email || null,
      emailVerified: !!u.emailVerified,
      displayName: u.displayName || null,
      photoURL: u.photoURL || null,
      disabled: !!u.disabled,
      providers: (u.providerData || []).map((p) => p.providerId),
      createdAt: u.metadata.creationTime,
      lastSignIn: u.metadata.lastSignInTime,
    });
  }
  pageToken = page.pageToken;
} while (pageToken);

writeFileSync(`${OUT}/auth-users.json`, JSON.stringify({ exportedAt: new Date().toISOString(), users: authUsers }, null, 2));

console.log("top-level collections:", Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(" "));
console.log("documents (incl. subcollections):", Object.keys(docs).length);
console.log("auth users:", authUsers.length);

// Breakdown by collection root for the report.
const byRoot = {};
for (const p of Object.keys(docs)) {
  const root = p.includes("/") ? p.split("/").slice(0, -1).join("/") : p;
  byRoot[root] = (byRoot[root] || 0) + 1;
}
console.log("paths:", JSON.stringify(byRoot, null, 1));
