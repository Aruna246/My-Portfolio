import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  onSnapshot,
  query,
  orderBy,
  serverTimestamp,
  writeBatch
} from 'firebase/firestore';
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { getFirebaseClients } from '../lib/firebase';
import { ContactMessage, PortfolioCMSData } from '../types';
import { sanitizePortfolioData } from '../utils/sanitizeData';

const PORTFOLIO_COLLECTION = 'portfolio';
const PORTFOLIO_DOC_ID = 'cms_data';
const MESSAGES_COLLECTION = 'messages';
const FIRESTORE_SAFE_BYTE_LIMIT = 950_000; // Firestore doc limit is 1,048,576 bytes

/**
 * Deeply removes `undefined` properties because Firestore rejects `undefined` field values.
 */
function sanitizeForFirestore<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/**
 * Fetches portfolio CMS document from Cloud Firestore.
 */
export async function fetchPortfolioFromFirebase(): Promise<PortfolioCMSData | null> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) return null;

  const docRef = doc(db, PORTFOLIO_COLLECTION, PORTFOLIO_DOC_ID);
  const snap = await getDoc(docRef);
  if (!snap.exists()) {
    return null;
  }

  const raw = snap.data();
  // Strip metadata fields before sanitizing CMS schema
  const { updatedAt: _updatedAt, ...cmsPayload } = raw;
  return sanitizePortfolioData(cmsPayload);
}

/**
 * Saves portfolio CMS document to Cloud Firestore.
 */
export async function savePortfolioToFirebase(data: PortfolioCMSData): Promise<void> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) {
    throw new Error('Firebase is not configured.');
  }

  const cleanPayload = sanitizeForFirestore(data);
  const byteSize = new Blob([JSON.stringify(cleanPayload)]).size;

  if (byteSize > FIRESTORE_SAFE_BYTE_LIMIT) {
    throw new Error(
      `Portfolio data (${Math.round(byteSize / 1024)} KB) exceeds Firestore's 1MB document limit. Ensure Firebase Storage is enabled for PDFs and large images.`
    );
  }

  const docRef = doc(db, PORTFOLIO_COLLECTION, PORTFOLIO_DOC_ID);
  await setDoc(docRef, {
    ...cleanPayload,
    updatedAt: serverTimestamp()
  });
}

/**
 * Subscribes to real-time updates on the portfolio CMS document in Cloud Firestore.
 */
export function subscribePortfolioFromFirebase(
  onData: (data: PortfolioCMSData) => void,
  onNotFound?: () => void,
  onError?: (err: Error) => void
): () => void {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) {
    return () => {};
  }

  const docRef = doc(db, PORTFOLIO_COLLECTION, PORTFOLIO_DOC_ID);
  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onNotFound?.();
        return;
      }
      const raw = snap.data();
      const { updatedAt: _updatedAt, ...cmsPayload } = raw;
      onData(sanitizePortfolioData(cmsPayload));
    },
    (err) => {
      console.error('Firestore portfolio subscription error:', err);
      onError?.(err);
    }
  );
}

/**
 * Subscribes to contact form messages in Cloud Firestore ordered newest-first.
 */
export function subscribeMessagesFromFirebase(
  onMessages: (msgs: ContactMessage[]) => void,
  onError?: (err: Error) => void
): () => void {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) {
    return () => {};
  }

  const q = query(collection(db, MESSAGES_COLLECTION), orderBy('createdAt', 'desc'));
  return onSnapshot(
    q,
    (snap) => {
      const items: ContactMessage[] = snap.docs.map((d) => {
        const val = d.data() as Partial<ContactMessage>;
        return {
          id: val.id || d.id,
          name: val.name || 'Visitor',
          email: val.email || '',
          subject: val.subject || 'Portfolio Inquiry',
          message: val.message || '',
          createdAt: val.createdAt || new Date().toISOString(),
          read: Boolean(val.read)
        };
      });
      onMessages(items);
    },
    (err) => {
      console.error('Firestore messages subscription error:', err);
      onError?.(err);
    }
  );
}

export async function addMessageToFirebase(msg: ContactMessage): Promise<void> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) return;

  await setDoc(doc(db, MESSAGES_COLLECTION, msg.id), sanitizeForFirestore(msg));
}

export async function markMessageReadInFirebase(id: string): Promise<void> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) return;

  await updateDoc(doc(db, MESSAGES_COLLECTION, id), { read: true });
}

export async function deleteMessageInFirebase(id: string): Promise<void> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) return;

  await deleteDoc(doc(db, MESSAGES_COLLECTION, id));
}

export async function clearAllMessagesInFirebase(): Promise<void> {
  const { db, isConfigured } = getFirebaseClients();
  if (!isConfigured || !db) return;

  const snap = await getDocs(collection(db, MESSAGES_COLLECTION));
  if (snap.empty) return;

  const batch = writeBatch(db);
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}

/**
 * Uploads a File (PDF or image) to Firebase Storage and returns its public HTTPS download URL.
 */
export async function uploadFileToFirebaseStorage(
  file: File,
  folder: 'resumes' | 'projects'
): Promise<string> {
  const { storage, isConfigured } = getFirebaseClients();
  if (!isConfigured || !storage) {
    throw new Error('Firebase Storage is not configured.');
  }

  const lastDot = file.name.lastIndexOf('.');
  const ext = lastDot !== -1 ? file.name.slice(lastDot) : '';
  const base = lastDot !== -1 ? file.name.slice(0, lastDot) : file.name;
  const cleanBase = base.replace(/[^a-zA-Z0-9_-]/g, '_') || 'file';
  const storagePath = `portfolio/${folder}/${cleanBase}_${Date.now()}${ext}`;

  const storageRef = ref(storage, storagePath);
  const metadata = file.type ? { contentType: file.type } : undefined;
  const snapshot = await uploadBytes(storageRef, file, metadata);
  return getDownloadURL(snapshot.ref);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

export interface UploadAssetResult {
  url: string;
  fileName: string;
  provider: 'firebase-storage' | 'local-server' | 'client-dataurl';
  warning?: string;
}

/**
 * Smart uploader:
 * 1. Firebase Storage (cloud permanent URL across all devices & production)
 * 2. Vite Dev Server `/api/upload` (when running locally without Firebase Storage)
 * 3. Client base64 DataURL (offline/IndexedDB fallback)
 */
export async function uploadAssetWithFallback(
  file: File,
  folder: 'resumes' | 'projects'
): Promise<UploadAssetResult> {
  const { isConfigured, storage } = getFirebaseClients();

  // 1. Try Firebase Storage first
  if (isConfigured && storage) {
    try {
      const firebaseUrl = await uploadFileToFirebaseStorage(file, folder);
      return {
        url: firebaseUrl,
        fileName: file.name,
        provider: 'firebase-storage'
      };
    } catch (err: any) {
      console.warn('Firebase Storage upload failed, attempting fallback:', err);
      const dataUrl = await readFileAsDataUrl(file);
      // Try local dev server only if available
      const localUrl = await tryLocalDevUpload(file.name, dataUrl);
      if (localUrl) {
        return {
          url: localUrl,
          fileName: file.name,
          provider: 'local-server',
          warning: `Firebase Storage upload failed (${err?.code || err?.message || 'check Storage rules'}). Saved to local server instead.`
        };
      }
      return {
        url: dataUrl,
        fileName: file.name,
        provider: 'client-dataurl',
        warning: `Firebase Storage upload failed (${err?.code || err?.message || 'check Storage rules/CORS'}). Saved in local cache; enable Firebase Storage for permanent cloud URLs.`
      };
    }
  }

  // 2. Fallback to local dev server `/api/upload` or client dataURL
  const dataUrl = await readFileAsDataUrl(file);
  const localUrl = await tryLocalDevUpload(file.name, dataUrl);
  if (localUrl) {
    return {
      url: localUrl,
      fileName: file.name,
      provider: 'local-server'
    };
  }

  return {
    url: dataUrl,
    fileName: file.name,
    provider: 'client-dataurl'
  };
}

async function tryLocalDevUpload(fileName: string, fileData: string): Promise<string | null> {
  try {
    const res = await fetch('/api/upload', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileName, fileData })
    });
    const contentType = res.headers.get('content-type') || '';
    if (res.ok && contentType.includes('application/json')) {
      const parsed = await res.json();
      if (parsed?.url) return parsed.url;
    }
  } catch {
    // Expected on static hosting (Vercel) where /api/upload does not exist
  }
  return null;
}

/**
 * Tests live read/write connectivity against Cloud Firestore.
 */
export async function testFirebaseConnection(): Promise<{
  ok: boolean;
  message: string;
}> {
  const { db, isConfigured, projectId } = getFirebaseClients();
  if (!isConfigured || !db) {
    return {
      ok: false,
      message: 'Firebase config is missing. Add your Firebase keys to connect.'
    };
  }

  try {
    const docRef = doc(db, PORTFOLIO_COLLECTION, PORTFOLIO_DOC_ID);
    await getDoc(docRef);
    return {
      ok: true,
      message: `Connected to Firebase project "${projectId}" (Firestore ready).`
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'Unable to reach Firestore. Check project ID and Firestore security rules.'
    };
  }
}
