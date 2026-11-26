/* Data layer entry point — one import for every module.
   =========================================================
   Supabase is the only backend: Firebase has been removed, so every operation
   below is the Firestore-shaped facade in js/db-supabase.js. The exports keep
   the names the app was written against (`doc`, `collection`, `getDoc`, …), so
   no call site had to change.

   `db` is still exported as a handle: the facade ignores it, but the app passes
   it to `doc(db, …)` / `collection(db, …)` everywhere.

   `ChatBoxAuth.user()` is the *Firebase* auth namespace and is always null now;
   the real session lives on `window.ChatBoxAuth` (Clerk), wrapped by an app
   adapter in src/app/60-accounts.js.
   ========================================================= */

import * as sb from "./db-supabase.js";

export function isSupabaseData() {
  return true;
}

export const db = sb.db;

export const ChatBoxAuth = {
  user: () => null
};

function impl() {
  return sb;
}

export const collection = (...a) => impl().collection(...a);
export const doc = (...a) => impl().doc(...a);
export const query = (...a) => impl().query(...a);
export const where = (...a) => impl().where(...a);
export const orderBy = (...a) => impl().orderBy(...a);
export const limit = (...a) => impl().limit(...a);
export const startAfter = (...a) => impl().startAfter(...a);
export const endBefore = (...a) => impl().endBefore(...a);

export const getDoc = (...a) => impl().getDoc(...a);
export const getDocs = (...a) => impl().getDocs(...a);
export const onSnapshot = (...a) => impl().onSnapshot(...a);

export const setDoc = (...a) => impl().setDoc(...a);
export const updateDoc = (...a) => impl().updateDoc(...a);
export const addDoc = (...a) => impl().addDoc(...a);
export const deleteDoc = (...a) => impl().deleteDoc(...a);
export const writeBatch = (...a) => impl().writeBatch(...a);

export const serverTimestamp = () => impl().serverTimestamp();
export const arrayUnion = (...a) => impl().arrayUnion(...a);
export const arrayRemove = (...a) => impl().arrayRemove(...a);
export const increment = (...a) => impl().increment(...a);
export const deleteField = () => impl().deleteField();

/* Timestamp is used as a namespace (`Timestamp.now()`, `Timestamp.fromDate`),
   never constructed by call sites, so a thin router is enough. */
export const Timestamp = {
  now: () => impl().Timestamp.now(),
  fromDate: (d) => impl().Timestamp.fromDate(d),
  fromMillis: (ms) => impl().Timestamp.fromMillis(ms),
};
