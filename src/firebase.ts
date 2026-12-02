import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, initializeFirestore, limit, query, where } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = initializeFirestore(
  app,
  {
    experimentalForceLongPolling: true,
  },
  (firebaseConfig as any).firestoreDatabaseId
);
export const auth = getAuth(app);

export async function readFirestoreDocById(collectionName: string, docId: string): Promise<any | null> {
  if (!docId) return null;
  const snap = await getDoc(doc(db, collectionName, docId));
  return snap.exists() ? { id: snap.id, ...(snap.data() as any) } : null;
}

export async function queryFirestoreDocFirst(collectionName: string, fieldPath: string, value: string): Promise<any | null> {
  if (!value) return null;
  const snap = await getDocs(query(collection(db, collectionName), where(fieldPath, '==', value), limit(1)));
  if (snap.empty) return null;
  const first = snap.docs[0];
  return { id: first.id, ...(first.data() as any) };
}

export { firebaseConfig };
export default app;
