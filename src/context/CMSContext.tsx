import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  PortfolioCMSData,
  ProfileData,
  AboutData,
  SkillCategory,
  ProjectItem,
  EducationItem,
  ExperienceItem,
  CtaData,
  ContactMessage,
  ResumeSettings
} from '../types';
import { initialPortfolioData } from '../initialData';
import { idbGet, idbSet } from '../utils/storage';
import { sanitizePortfolioData } from '../utils/sanitizeData';
import { getFirebaseClients } from '../lib/firebase';
import {
  savePortfolioToFirebase,
  subscribePortfolioFromFirebase,
  subscribeMessagesFromFirebase,
  addMessageToFirebase,
  markMessageReadInFirebase,
  deleteMessageInFirebase,
  clearAllMessagesInFirebase
} from '../services/firebaseService';

const STORAGE_KEY = 'indhu_portfolio_cms_v4';
const MESSAGES_KEY = 'indhu_portfolio_messages_v2';

interface CMSContextType {
  data: PortfolioCMSData;
  messages: ContactMessage[];
  isAdminOpen: boolean;
  activeProjectModal: ProjectItem | null;
  isResumeModalOpen: boolean;
  activeSection: string;
  isEditMode: boolean; // visual highlight mode

  // Admin Auth state
  isAdminAuthenticated: boolean;
  isAuthModalOpen: boolean;
  setIsAuthModalOpen: (open: boolean) => void;
  loginAdmin: (username: string, pass: string) => boolean;
  logoutAdmin: () => void;
  openAdmin: () => void;

  // Modal / Drawer toggles
  setIsAdminOpen: (open: boolean) => void;
  setActiveProjectModal: (project: ProjectItem | null) => void;
  setIsResumeModalOpen: (open: boolean) => void;
  setActiveSection: (section: string) => void;
  setIsEditMode: (edit: boolean) => void;

  // CMS update methods
  updateProfile: (profile: Partial<ProfileData>) => void;
  updateAbout: (about: Partial<AboutData>) => void;
  updateSkills: (categories: SkillCategory[]) => void;
  addSkill: (categoryId: string, skillName: string, proficiency: number) => void;
  deleteSkill: (categoryId: string, skillId: string) => void;
  updateSkillItem: (categoryId: string, skillId: string, name: string, proficiency: number) => void;
  
  // Projects
  addProject: (project: Omit<ProjectItem, 'id'>) => void;
  updateProject: (id: string, project: Partial<ProjectItem>) => void;
  deleteProject: (id: string) => void;
  reorderProjects: (projects: ProjectItem[]) => void;

  // Education & Experience
  addEducation: (edu: Omit<EducationItem, 'id'>) => void;
  updateEducation: (id: string, edu: Partial<EducationItem>) => void;
  deleteEducation: (id: string) => void;

  addExperience: (exp: Omit<ExperienceItem, 'id'>) => void;
  updateExperience: (id: string, exp: Partial<ExperienceItem>) => void;
  deleteExperience: (id: string) => void;

  // CTA & Resume
  updateCta: (cta: Partial<CtaData>) => void;
  updateResumeSettings: (settings: Partial<ResumeSettings>) => void;

  // Messages
  addMessage: (msg: { name: string; email: string; subject: string; message: string }) => void;
  markMessageRead: (id: string) => void;
  deleteMessage: (id: string) => void;
  clearAllMessages: () => void;

  // Backup & Restore
  exportDataJSON: () => string;
  importDataJSON: (jsonStr: string) => boolean;
  resetToDefaults: () => void;

  // Firebase Database & Storage Status
  firebaseConfigured: boolean;
  firebaseProjectId: string | null;
  firebaseConfigSource: 'env' | 'none';
  syncStatus: 'idle' | 'syncing' | 'synced' | 'error' | 'offline';
  lastSyncError: string | null;
  syncToFirebaseNow: () => Promise<boolean>;
  refreshFirebaseConnection: () => void;
}

const CMSContext = createContext<CMSContextType | undefined>(undefined);

const ADMIN_AUTH_KEY = 'indhu_portfolio_admin_auth_v1';
const ADMIN_USER = 'Indhu@24';
const ADMIN_PASS = 'Indhu9363';

export const CMSProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [data, setData] = useState<PortfolioCMSData>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        return sanitizePortfolioData(JSON.parse(saved));
      }
    } catch (e) {
      console.warn('Failed to load portfolio CMS state from local storage:', e);
    }
    return initialPortfolioData;
  });

  const [messages, setMessages] = useState<ContactMessage[]>(() => {
    try {
      const saved = localStorage.getItem(MESSAGES_KEY);
      if (saved) {
        return JSON.parse(saved);
      }
    } catch (e) {
      console.warn('Failed to load contact messages:', e);
    }
    return [
      {
        id: 'msg-seed-1',
        name: 'Technical Recruiter',
        email: 'recruiting@innovate-tech.io',
        subject: 'Software Engineer Internship / Junior Role Opportunity',
        message: 'Hi Indhu, loved your Student Management System and E-Commerce storefront work. Would you be open for a quick introductory call next week?',
        createdAt: '2026-08-12T14:30:00.000Z',
        read: false
      }
    ];
  });

  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true' || localStorage.getItem(ADMIN_AUTH_KEY) === 'true';
    } catch (e) {
      return false;
    }
  });

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [activeProjectModal, setActiveProjectModal] = useState<ProjectItem | null>(null);
  const [isResumeModalOpen, setIsResumeModalOpen] = useState(false);
  const [activeSection, setActiveSection] = useState('home');
  const [isEditMode, setIsEditMode] = useState(false);
  const lastSavedJsonRef = useRef<string>('');
  const [connectionVersion, setConnectionVersion] = useState(0);
  const initialClient = getFirebaseClients();
  const [firebaseConfigured, setFirebaseConfigured] = useState<boolean>(initialClient.isConfigured);
  const [firebaseProjectId, setFirebaseProjectId] = useState<string | null>(initialClient.projectId);
  const [firebaseConfigSource, setFirebaseConfigSource] = useState<'env' | 'none'>(initialClient.source);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error' | 'offline'>(
    initialClient.isConfigured ? 'syncing' : 'offline'
  );
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);

  const refreshFirebaseConnection = () => {
    const client = getFirebaseClients();
    setFirebaseConfigured(client.isConfigured);
    setFirebaseProjectId(client.projectId);
    setFirebaseConfigSource(client.source);
    setSyncStatus(client.isConfigured ? 'syncing' : 'offline');
    setLastSyncError(null);
    setConnectionVersion((v) => v + 1);
  };

  // Login handler
  const loginAdmin = (username: string, pass: string): boolean => {
    if (username === ADMIN_USER && pass === ADMIN_PASS) {
      setIsAdminAuthenticated(true);
      try {
        sessionStorage.setItem(ADMIN_AUTH_KEY, 'true');
      } catch (e) {}
      setIsAuthModalOpen(false);
      setIsAdminOpen(true);
      return true;
    }
    return false;
  };

  const logoutAdmin = () => {
    setIsAdminAuthenticated(false);
    try {
      sessionStorage.removeItem(ADMIN_AUTH_KEY);
      localStorage.removeItem(ADMIN_AUTH_KEY);
    } catch (e) {}
    setIsAdminOpen(false);
    setIsEditMode(false);
  };

  const openAdmin = () => {
    if (isAdminAuthenticated) {
      setIsAdminOpen(true);
    } else {
      setIsAuthModalOpen(true);
    }
  };

  // On mount (or Firebase config refresh): Subscribe to Firebase Firestore + fallback to local server / IndexedDB
  useEffect(() => {
    let isMounted = true;
    const client = getFirebaseClients();
    setFirebaseConfigured(client.isConfigured);
    setFirebaseProjectId(client.projectId);
    setFirebaseConfigSource(client.source);

    let unsubPortfolio = () => {};
    let unsubMessages = () => {};

    async function loadLocalFallback() {
      try {
        const res = await fetch('/api/portfolio');
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const serverData = await res.json();
          if (serverData && !serverData.notFound && isMounted) {
            const clean = sanitizePortfolioData(serverData);
            const jsonStr = JSON.stringify(clean);
            lastSavedJsonRef.current = jsonStr;
            setData(clean);
            idbSet('portfolio_data', clean);
            try {
              localStorage.setItem(STORAGE_KEY, jsonStr);
            } catch (e) {}
            return clean;
          }
        }
      } catch (err) {
        console.warn('Local server portfolio API not reachable, checking IndexedDB cache:', err);
      }

      try {
        const idbData = await idbGet<PortfolioCMSData>('portfolio_data');
        if (idbData && isMounted) {
          const clean = sanitizePortfolioData(idbData);
          lastSavedJsonRef.current = JSON.stringify(clean);
          setData(clean);
          return clean;
        }
      } catch (err) {
        console.warn('IndexedDB read failed:', err);
      }
      return null;
    }

    if (client.isConfigured) {
      setSyncStatus('syncing');

      unsubPortfolio = subscribePortfolioFromFirebase(
        (remoteData) => {
          if (!isMounted) return;
          const jsonStr = JSON.stringify(remoteData);
          if (jsonStr !== lastSavedJsonRef.current) {
            lastSavedJsonRef.current = jsonStr;
            setData(remoteData);
            idbSet('portfolio_data', remoteData);
            try {
              localStorage.setItem(STORAGE_KEY, jsonStr);
            } catch (e) {}
          }
          setSyncStatus('synced');
          setLastSyncError(null);
        },
        async () => {
          // Document doesn't exist in Firestore yet — seed it from local server data or current state
          if (!isMounted) return;
          try {
            const fallbackData = (await loadLocalFallback()) || data;
            await savePortfolioToFirebase(fallbackData);
            if (isMounted) {
              lastSavedJsonRef.current = JSON.stringify(fallbackData);
              setSyncStatus('synced');
              setLastSyncError(null);
            }
          } catch (seedErr: any) {
            console.warn('Initial Firestore seed failed:', seedErr);
            if (isMounted) {
              setSyncStatus('error');
              setLastSyncError(seedErr?.message || 'Failed to initialize Firestore document.');
            }
          }
        },
        (err) => {
          if (!isMounted) return;
          setSyncStatus('error');
          setLastSyncError(err?.message || 'Firestore connection error.');
          loadLocalFallback();
        }
      );

      unsubMessages = subscribeMessagesFromFirebase(
        (remoteMsgs) => {
          if (!isMounted) return;
          setMessages(remoteMsgs);
        },
        (err) => {
          console.warn('Firestore messages sync notice:', err);
        }
      );
    } else {
      setSyncStatus('offline');
      loadLocalFallback();
    }

    return () => {
      isMounted = false;
      unsubPortfolio();
      unsubMessages();
    };
  }, [connectionVersion]);

  // Persistent Sync to IndexedDB, LocalStorage, Firebase Firestore, and optional local dev API
  useEffect(() => {
    const currentJson = JSON.stringify(data);

    // 1. Always save to IndexedDB (no 5MB quota limit)
    idbSet('portfolio_data', data);

    // 2. Try saving to localStorage for quick bootstrap
    try {
      localStorage.setItem(STORAGE_KEY, currentJson);
    } catch (e) {
      console.warn('localStorage quota exceeded; saved safely to IndexedDB/Firebase instead.');
    }

    // Skip remote write on initial mount or when update originated from Firestore snapshot
    if (!lastSavedJsonRef.current) {
      lastSavedJsonRef.current = currentJson;
      return;
    }

    if (lastSavedJsonRef.current === currentJson) {
      return;
    }

    lastSavedJsonRef.current = currentJson;

    const timer = setTimeout(async () => {
      // 3. Sync to Firebase Firestore (Primary Cloud Database for Desktop, Mobile & Vercel)
      const client = getFirebaseClients();
      if (client.isConfigured) {
        setSyncStatus('syncing');
        try {
          await savePortfolioToFirebase(data);
          setSyncStatus('synced');
          setLastSyncError(null);
        } catch (err: any) {
          console.error('Firebase Firestore sync failed:', err);
          setSyncStatus('error');
          setLastSyncError(err?.message || 'Failed to save changes to Firestore.');
        }
      }

      // 4. Optional local dev server backup (only works on Vite dev server)
      if (
        typeof window !== 'undefined' &&
        (window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1' ||
          window.location.hostname.startsWith('192.168.') ||
          window.location.hostname.startsWith('10.'))
      ) {
        fetch('/api/portfolio', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: currentJson
        }).catch(() => {});
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [data, connectionVersion]);

  const syncToFirebaseNow = async (): Promise<boolean> => {
    const client = getFirebaseClients();
    if (!client.isConfigured) {
      setSyncStatus('offline');
      setLastSyncError('Firebase is not configured.');
      return false;
    }
    setSyncStatus('syncing');
    try {
      await savePortfolioToFirebase(data);
      lastSavedJsonRef.current = JSON.stringify(data);
      setSyncStatus('synced');
      setLastSyncError(null);
      return true;
    } catch (err: any) {
      setSyncStatus('error');
      setLastSyncError(err?.message || 'Manual sync failed.');
      return false;
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(MESSAGES_KEY, JSON.stringify(messages));
    } catch (e) {
      console.error('Failed to persist messages:', e);
    }
  }, [messages]);

  // Profile update
  const updateProfile = (profile: Partial<ProfileData>) => {
    setData((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        ...profile,
        socials: {
          ...prev.profile.socials,
          ...(profile.socials || {})
        }
      }
    }));
  };

  // About update
  const updateAbout = (about: Partial<AboutData>) => {
    setData((prev) => ({
      ...prev,
      about: {
        ...prev.about,
        ...about
      }
    }));
  };

  // Skills
  const updateSkills = (categories: SkillCategory[]) => {
    setData((prev) => ({
      ...prev,
      skillsCategories: categories
    }));
  };

  const addSkill = (categoryId: string, skillName: string, proficiency: number) => {
    setData((prev) => ({
      ...prev,
      skillsCategories: prev.skillsCategories.map((cat) => {
        if (cat.id === categoryId) {
          return {
            ...cat,
            skills: [
              ...cat.skills,
              {
                id: `sk-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
                name: skillName,
                proficiency: Math.min(100, Math.max(1, proficiency))
              }
            ]
          };
        }
        return cat;
      })
    }));
  };

  const deleteSkill = (categoryId: string, skillId: string) => {
    setData((prev) => ({
      ...prev,
      skillsCategories: prev.skillsCategories.map((cat) => {
        if (cat.id === categoryId) {
          return {
            ...cat,
            skills: cat.skills.filter((s) => s.id !== skillId)
          };
        }
        return cat;
      })
    }));
  };

  const updateSkillItem = (
    categoryId: string,
    skillId: string,
    name: string,
    proficiency: number
  ) => {
    setData((prev) => ({
      ...prev,
      skillsCategories: prev.skillsCategories.map((cat) => {
        if (cat.id === categoryId) {
          return {
            ...cat,
            skills: cat.skills.map((s) =>
              s.id === skillId ? { ...s, name, proficiency: Math.min(100, Math.max(1, proficiency)) } : s
            )
          };
        }
        return cat;
      })
    }));
  };

  // Projects
  const addProject = (project: Omit<ProjectItem, 'id'>) => {
    const newProject: ProjectItem = {
      ...project,
      id: `p-${Date.now()}`
    };
    setData((prev) => ({
      ...prev,
      projects: [newProject, ...prev.projects]
    }));
  };

  const updateProject = (id: string, project: Partial<ProjectItem>) => {
    setData((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === id ? { ...p, ...project } : p))
    }));
  };

  const deleteProject = (id: string) => {
    setData((prev) => ({
      ...prev,
      projects: prev.projects.filter((p) => p.id !== id)
    }));
  };

  const reorderProjects = (projects: ProjectItem[]) => {
    setData((prev) => ({
      ...prev,
      projects
    }));
  };

  // Education
  const addEducation = (edu: Omit<EducationItem, 'id'>) => {
    const newEdu: EducationItem = {
      ...edu,
      id: `edu-${Date.now()}`
    };
    setData((prev) => ({
      ...prev,
      education: [...prev.education, newEdu]
    }));
  };

  const updateEducation = (id: string, edu: Partial<EducationItem>) => {
    setData((prev) => ({
      ...prev,
      education: prev.education.map((e) => (e.id === id ? { ...e, ...edu } : e))
    }));
  };

  const deleteEducation = (id: string) => {
    setData((prev) => ({
      ...prev,
      education: prev.education.filter((e) => e.id !== id)
    }));
  };

  // Experience
  const addExperience = (exp: Omit<ExperienceItem, 'id'>) => {
    const newExp: ExperienceItem = {
      ...exp,
      id: `exp-${Date.now()}`
    };
    setData((prev) => ({
      ...prev,
      experience: [...prev.experience, newExp]
    }));
  };

  const updateExperience = (id: string, exp: Partial<ExperienceItem>) => {
    setData((prev) => ({
      ...prev,
      experience: prev.experience.map((e) => (e.id === id ? { ...e, ...exp } : e))
    }));
  };

  const deleteExperience = (id: string) => {
    setData((prev) => ({
      ...prev,
      experience: prev.experience.filter((e) => e.id !== id)
    }));
  };

  // CTA
  const updateCta = (cta: Partial<CtaData>) => {
    setData((prev) => ({
      ...prev,
      cta: {
        ...prev.cta,
        ...cta
      }
    }));
  };

  // Resume Settings
  const updateResumeSettings = (settings: Partial<ResumeSettings>) => {
    setData((prev) => ({
      ...prev,
      resume: {
        ...prev.resume,
        ...settings
      }
    }));
  };

  // Messages (saved to local state + Firebase Firestore)
  const addMessage = (msg: { name: string; email: string; subject: string; message: string }) => {
    const newMsg: ContactMessage = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: msg.name,
      email: msg.email,
      subject: msg.subject || 'Portfolio Inquiry',
      message: msg.message,
      createdAt: new Date().toISOString(),
      read: false
    };
    setMessages((prev) => [newMsg, ...prev]);
    addMessageToFirebase(newMsg).catch((err) =>
      console.warn('Failed to save message to Firebase:', err)
    );
  };

  const markMessageRead = (id: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === id ? { ...m, read: true } : m))
    );
    markMessageReadInFirebase(id).catch((err) =>
      console.warn('Failed to mark message read in Firebase:', err)
    );
  };

  const deleteMessage = (id: string) => {
    setMessages((prev) => prev.filter((m) => m.id !== id));
    deleteMessageInFirebase(id).catch((err) =>
      console.warn('Failed to delete message in Firebase:', err)
    );
  };

  const clearAllMessages = () => {
    setMessages([]);
    clearAllMessagesInFirebase().catch((err) =>
      console.warn('Failed to clear messages in Firebase:', err)
    );
  };

  // Export / Import
  const exportDataJSON = () => {
    return JSON.stringify(data, null, 2);
  };

  const importDataJSON = (jsonStr: string): boolean => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed && parsed.profile && parsed.about && parsed.skillsCategories) {
        setData(parsed);
        return true;
      }
    } catch (e) {
      console.error('Invalid JSON structure for portfolio CMS import:', e);
    }
    return false;
  };

  const resetToDefaults = () => {
    setData(initialPortfolioData);
    localStorage.removeItem(STORAGE_KEY);
  };

  return (
    <CMSContext.Provider
      value={{
        data,
        messages,
        isAdminOpen,
        activeProjectModal,
        isResumeModalOpen,
        activeSection,
        isEditMode,
        isAdminAuthenticated,
        isAuthModalOpen,
        setIsAuthModalOpen,
        loginAdmin,
        logoutAdmin,
        openAdmin,
        setIsAdminOpen,
        setActiveProjectModal,
        setIsResumeModalOpen,
        setActiveSection,
        setIsEditMode,
        updateProfile,
        updateAbout,
        updateSkills,
        addSkill,
        deleteSkill,
        updateSkillItem,
        addProject,
        updateProject,
        deleteProject,
        reorderProjects,
        addEducation,
        updateEducation,
        deleteEducation,
        addExperience,
        updateExperience,
        deleteExperience,
        updateCta,
        updateResumeSettings,
        addMessage,
        markMessageRead,
        deleteMessage,
        clearAllMessages,
        exportDataJSON,
        importDataJSON,
        resetToDefaults,
        firebaseConfigured,
        firebaseProjectId,
        firebaseConfigSource,
        syncStatus,
        lastSyncError,
        syncToFirebaseNow,
        refreshFirebaseConnection
      }}
    >
      {children}
    </CMSContext.Provider>
  );
};

export const useCMS = () => {
  const context = useContext(CMSContext);
  if (!context) {
    throw new Error('useCMS must be used within a CMSProvider');
  }
  return context;
};
