// Run with the Firebase CLI from the project root:
// firebase emulators:exec --only firestore,storage --project demo-split-local "node --test scripts/test-firebase-rules.mjs"
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { initializeApp, deleteApp } from "firebase/app";
import {
  getFirestore, connectFirestoreEmulator, doc, getDocFromServer, setDoc, terminate, setLogLevel,
} from "firebase/firestore";
import { getStorage, connectStorageEmulator, ref, getBytes, uploadBytes } from "firebase/storage";

function localPort(key) {
  const match = /^(?:127\.0\.0\.1|localhost):(\d+)$/.exec(process.env[key] ?? "");
  assert.ok(match, `Run inside local emulators. Missing loopback address for ${key}`);
  return Number(match[1]);
}

const firestorePort = localPort("FIRESTORE_EMULATOR_HOST");
const storagePort = localPort("FIREBASE_STORAGE_EMULATOR_HOST");
const projectId = "demo-split-local";
const id = randomUUID();
setLogLevel("silent");

const staff = { email: "editor@englead.jp", email_verified: true, firebase: { sign_in_provider: "google.com" } };
const guest = {
  email: "guest@example.invalid", email_verified: true, firebase: { sign_in_provider: "password" },
  kanafuri_email: "guest@example.invalid",
};

for (const [name, claims, allowed] of [
  ["staff", staff, true],
  ["registered external member", guest, true],
  ["signed out", null, false],
  ["anonymous", { firebase: { sign_in_provider: "anonymous" } }, false],
  ["unverified staff", { ...staff, email_verified: false }, false],
  ["unregistered Google account", { ...staff, email: "editor@example.invalid" }, false],
  ["unregistered external member", { ...guest, kanafuri_email: null }, false],
  ["changed external email", { ...guest, email: "different@example.invalid" }, false],
]) {
  test(name, async (t) => {
    const app = initializeApp({ projectId, storageBucket: projectId + ".appspot.com", apiKey: "demo" }, randomUUID());
    const db = getFirestore(app);
    const storage = getStorage(app);
    t.after(async () => { await terminate(db); await deleteApp(app); });
    const options = claims ? { mockUserToken: { sub: randomUUID(), ...claims } } : {};
    connectFirestoreEmulator(db, "127.0.0.1", firestorePort, options);
    connectStorageEmulator(storage, "127.0.0.1", storagePort, options);

    for (const path of [`series/${id}`, `split_users/${id}`, `projects/${id}/sections/example`]) {
      const item = doc(db, path);
      if (allowed) {
        await setDoc(item, { test: id });
        assert.equal((await getDocFromServer(item)).data().test, id);
      } else {
        await assert.rejects(getDocFromServer(item), { code: "permission-denied" });
        await assert.rejects(setDoc(item, { test: id }), { code: "permission-denied" });
      }
    }
    for (const path of [`audio/${id}/example.mp3`, `projects/${id}/sections/example/script.txt`]) {
      const item = ref(storage, path);
      const data = new Uint8Array([1, 2, 3]);
      if (allowed) {
        await uploadBytes(item, data);
        assert.deepEqual(new Uint8Array(await getBytes(item)), data);
      } else {
        const denied = (error) => ["storage/unauthorized", "storage/unauthenticated"].includes(error.code);
        await assert.rejects(getBytes(item), denied);
        await assert.rejects(uploadBytes(item, data), denied);
      }
    }
  });
}
