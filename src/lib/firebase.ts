import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { getFirestore, Firestore } from 'firebase/firestore';
import { getStorage, FirebaseStorage } from 'firebase/storage';

export interface FirebaseConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
  measurementId?: string;
}

export function getEnvFirebaseConfig(): Partial<FirebaseConfig> {
  return {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY?.trim() || '',
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || '',
    projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID?.trim() || '',
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || '',
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '',
    appId: import.meta.env.VITE_FIREBASE_APP_ID?.trim() || '',
    measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID?.trim() || ''
  };
}

function isValidConfig(cfg: Partial<FirebaseConfig> | null | undefined): cfg is FirebaseConfig {
  return Boolean(
    cfg &&
      cfg.apiKey &&
      cfg.apiKey.length > 5 &&
      cfg.projectId &&
      cfg.projectId.length > 2 &&
      cfg.appId &&
      cfg.appId.length > 5
  );
}

export function getEffectiveFirebaseConfig(): {
  config: FirebaseConfig | null;
  source: 'env' | 'none';
} {
  const envCfg = getEnvFirebaseConfig();
  if (isValidConfig(envCfg)) {
    return {
      config: {
        apiKey: envCfg.apiKey,
        authDomain: envCfg.authDomain || `${envCfg.projectId}.firebaseapp.com`,
        projectId: envCfg.projectId,
        storageBucket: envCfg.storageBucket || `${envCfg.projectId}.firebasestorage.app`,
        messagingSenderId: envCfg.messagingSenderId || '',
        appId: envCfg.appId,
        ...(envCfg.measurementId ? { measurementId: envCfg.measurementId } : {})
      },
      source: 'env'
    };
  }

  return { config: null, source: 'none' };
}

let cachedApp: FirebaseApp | null = null;
let cachedDb: Firestore | null = null;
let cachedStorage: FirebaseStorage | null = null;

export function getFirebaseClients(): {
  app: FirebaseApp | null;
  db: Firestore | null;
  storage: FirebaseStorage | null;
  isConfigured: boolean;
  source: 'env' | 'none';
  projectId: string | null;
  config: FirebaseConfig | null;
} {
  const { config, source } = getEffectiveFirebaseConfig();

  if (!config) {
    return {
      app: null,
      db: null,
      storage: null,
      isConfigured: false,
      source: 'none',
      projectId: null,
      config: null
    };
  }

  try {
    if (!cachedApp) {
      const existing = getApps();
      cachedApp = existing.length > 0 ? getApp() : initializeApp(config);
    }

    if (!cachedDb && cachedApp) {
      cachedDb = getFirestore(cachedApp);
    }

    if (!cachedStorage && cachedApp) {
      cachedStorage = getStorage(cachedApp);
    }

    return {
      app: cachedApp,
      db: cachedDb,
      storage: cachedStorage,
      isConfigured: true,
      source,
      projectId: config.projectId,
      config
    };
  } catch (err) {
    console.error('Failed to initialize Firebase client:', err);
    return {
      app: null,
      db: null,
      storage: null,
      isConfigured: false,
      source,
      projectId: config.projectId,
      config
    };
  }
}

export function isFirebaseConfigured(): boolean {
  return getFirebaseClients().isConfigured;
}
