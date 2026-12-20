/**
 * DesiRide — Firebase Configuration (Single-File Setup)
 * ----------------------------------------------------
 * 1. Go to https://console.firebase.google.com and create a free project.
 * 2. Enable Authentication -> Sign-in method -> Google.
 * 3. Create a Cloud Firestore database.
 * 4. Register a Web App and paste your config values below, replacing every "YOUR_..." placeholder.
 */

import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  inMemoryPersistence,
} from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

export const firebaseConfig = {
  apiKey: 'AIzaSyAZoLgobl79sibsmooAy6VHQnKuBpTgSSA',
  authDomain: 'desiride-53b57.firebaseapp.com',
  projectId: 'desiride-53b57',
  storageBucket: 'desiride-53b57.firebasestorage.app',
  messagingSenderId: '304978881463',
  appId: '1:304978881463:web:b58e264c5775faaeef1632',
  measurementId: 'G-Q4Y8VDXRD1',
};

function hasValidConfig(config) {
  const requiredKeys = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return requiredKeys.every((key) => {
    const val = config[key];
    return typeof val === 'string' && val.trim().length > 0 && !val.includes('YOUR_');
  });
}

export const firestoreDatabaseId = 'desiride';

export const isFirebaseConfigured = hasValidConfig(firebaseConfig);

/** @type {import('firebase/app').FirebaseApp | null} */
let app = null;
/** @type {import('firebase/auth').Auth | null} */
let auth = null;
/** @type {import('firebase/firestore').Firestore | null} */
let db = null;
/** @type {import('firebase/auth').GoogleAuthProvider | null} */
let googleProvider = null;
/** @type {string | null} */
let firebaseInitError = null;

if (isFirebaseConfigured) {
  try {
    app = initializeApp(firebaseConfig);
    try {
      auth = initializeAuth(app, {
        persistence: [
          indexedDBLocalPersistence,
          browserLocalPersistence,
          browserSessionPersistence,
          inMemoryPersistence,
        ],
        popupRedirectResolver: browserPopupRedirectResolver,
      });
    } catch {
      auth = getAuth(app);
    }
    db = getFirestore(app, firestoreDatabaseId);
    googleProvider = new GoogleAuthProvider();
    googleProvider.setCustomParameters({ prompt: 'select_account' });
  } catch (err) {
    firebaseInitError = err instanceof Error ? err.message : 'Firebase initialization failed';
  }
}

export { app, auth, db, googleProvider, firebaseInitError };
