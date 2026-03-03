/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  Wand2, 
  Image as ImageIcon, 
  Layout, 
  Code, 
  Eye, 
  Download, 
  Loader2, 
  Plus, 
  X,
  Sparkles,
  Monitor,
  Smartphone,
  Tablet,
  ExternalLink,
  MessageSquare,
  Send,
  Github,
  RefreshCw,
  History,
  Trash2,
  Clock,
  Save,
  CheckCircle2
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { generateWebsite } from './services/gemini';
import { Content } from "@google/genai";

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface UploadedImage {
  id: string;
  url: string;
  data: string;
  mimeType: string;
}

interface Project {
  id: string;
  name?: string;
  timestamp: number;
  prompt: string;
  images: UploadedImage[];
  html: string;
  history: Content[];
}

export default function App() {
  const [projectName, setProjectName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [followUpPrompt, setFollowUpPrompt] = useState('');
  const [images, setImages] = useState<UploadedImage[]>([]);
  const [followUpImages, setFollowUpImages] = useState<UploadedImage[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatedHtml, setGeneratedHtml] = useState<string | null>(null);
  const [history, setHistory] = useState<Content[]>([]);
  const [viewMode, setViewMode] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [activeTab, setActiveTab] = useState<'preview' | 'code'>('preview');
  
  // Projects History State
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentProjectId, setCurrentProjectId] = useState<string | null>(null);
  const [showHistoryPanel, setShowHistoryPanel] = useState(false);
  const [isLoadingProjects, setIsLoadingProjects] = useState(true);
  
  // GitHub State
  const [githubConnected, setGithubConnected] = useState(false);
  const [repos, setRepos] = useState<any[]>([]);
  const [selectedRepo, setSelectedRepo] = useState<string>('');
  const [githubPath, setGithubPath] = useState('');
  const [isPushing, setIsPushing] = useState(false);
  const [showGithubPanel, setShowGithubPanel] = useState(false);
  const [sessionId, setSessionId] = useState<string>('');
  const [githubToken, setGithubToken] = useState<string | null>(() => {
    return localStorage.getItem('aura_build_github_token');
  });

  const fileInputRef = useRef<HTMLInputElement>(null);
  const followUpFileInputRef = useRef<HTMLInputElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // Fetch projects from server on mount
  useEffect(() => {
    const fetchProjects = async () => {
      try {
        const res = await fetch('/api/projects');
        if (res.ok) {
          const data = await res.json();
          setProjects(data);
          
          // Load latest project if none selected and not prefilling
          const urlParams = new URLSearchParams(window.location.search);
          if (data.length > 0 && !generatedHtml && !currentProjectId && !urlParams.get('prefill')) {
            loadProject(data[0]);
          }
        }
      } catch (e) {
        console.error('Failed to fetch projects:', e);
      } finally {
        setIsLoadingProjects(false);
      }
    };
    fetchProjects();
  }, []);

  // Sync history with GitHub when connected
  useEffect(() => {
    const syncHistory = async () => {
      if (!githubToken || !selectedRepo) return;
      
      try {
        const res = await fetch(`/api/github/history?repo=${encodeURIComponent(selectedRepo)}`, {
          headers: { 'Authorization': `Bearer ${githubToken}` }
        });
        
        if (res.ok) {
          const githubProjects: Project[] = await res.json();
          
          if (githubProjects.length > 0) {
            setProjects(prev => {
              // Merge local and GitHub projects, preferring newer ones
              const merged = [...prev];
              for (const gp of githubProjects) {
                const existingIndex = merged.findIndex(p => p.id === gp.id);
                if (existingIndex >= 0) {
                  if (gp.timestamp > merged[existingIndex].timestamp) {
                    merged[existingIndex] = gp;
                  }
                } else {
                  merged.push(gp);
                }
              }
              // Sort by timestamp descending
              return merged.sort((a, b) => b.timestamp - a.timestamp);
            });
          }
        }
      } catch (e) {
        console.error('Failed to sync history with GitHub:', e);
      }
    };
    
    syncHistory();
  }, [githubToken, selectedRepo]);

  const loadProject = (project: Project) => {
    setProjectName(project.name || '');
    setPrompt(project.prompt);
    setImages(project.images);
    setGeneratedHtml(project.html);
    setHistory(project.history);
    setCurrentProjectId(project.id);
    setActiveTab('preview');
    setShowHistoryPanel(false);
  };

  const deleteProject = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      const res = await fetch(`/api/projects/${id}`, { method: 'DELETE' });
      if (res.ok) {
        setProjects(prev => {
          const newProjects = prev.filter(p => p.id !== id);
          // Sync deletion to GitHub if connected
          if (githubToken && selectedRepo) {
            fetch('/api/github/history', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${githubToken}`
              },
              body: JSON.stringify({ repo: selectedRepo, projects: newProjects })
            }).catch(console.error);
          }
          return newProjects;
        });
        if (currentProjectId === id) {
          setCurrentProjectId(null);
          setGeneratedHtml(null);
          setPrompt('');
          setImages([]);
          setHistory([]);
        }
      }
    } catch (e) {
      console.error('Failed to delete project:', e);
    }
  };

  const saveProjectToServer = async (project: Project) => {
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(project)
      });
      if (res.ok) {
        const savedProject = await res.json();
        setProjects(prev => {
          const filtered = prev.filter(p => p.id !== savedProject.id);
          const newProjects = [savedProject, ...filtered];
          
          // Sync to GitHub if connected
          if (githubToken && selectedRepo) {
            fetch('/api/github/history', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${githubToken}`
              },
              body: JSON.stringify({ repo: selectedRepo, projects: newProjects })
            }).catch(console.error);
          }
          
          return newProjects;
        });
        setCurrentProjectId(savedProject.id);
      }
    } catch (e) {
      console.error('Failed to save project:', e);
    }
  };

  // Auto-generate path when HTML is generated
  useEffect(() => {
    if (generatedHtml) {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      
      let folderName = '';
      
      if (projectName.trim()) {
        folderName = projectName.toLowerCase().replace(/[^a-z0-9]/g, '-');
      } else {
        // Create a slug from the prompt (first 20 chars, alphanumeric only)
        const slug = prompt.toLowerCase()
          .replace(/[^a-z0-9]/g, '-')
          .split('-')
          .filter(Boolean)
          .slice(0, 3)
          .join('-');
        folderName = slug ? `${slug}-${timestamp}` : `site-${timestamp}`;
      }
      
      setGithubPath(`${folderName}/index.html`);
    }
  }, [generatedHtml, projectName]);

  useEffect(() => {
    checkGithubStatus();
    window.addEventListener('message', handleOAuthMessage);
    
    // Check for prefill data in URL
    const urlParams = new URLSearchParams(window.location.search);
    const prefillId = urlParams.get('prefill');
    if (prefillId) {
      fetchPrefillData(prefillId);
    }

    return () => window.removeEventListener('message', handleOAuthMessage);
  }, []);

  const fetchPrefillData = async (id: string) => {
    try {
      const res = await fetch(`/api/prefill/${id}`);
      if (res.ok) {
        const data = await res.json();
        if (data.projectName) setProjectName(data.projectName);
        if (data.prompt) setPrompt(data.prompt);
        if (data.images && Array.isArray(data.images)) {
          setImages(data.images.map((img: any, idx: number) => ({
            id: `prefill-${idx}`,
            url: img.url || img, // Handle both object and string
            data: img.data || img,
            mimeType: img.mimeType || 'image/png'
          })));
        }
        if (data.autoGenerate) {
          // We need to wait for state to update or pass directly
          const prefilledImages = data.images.map((img: any, idx: number) => ({
            id: `prefill-${idx}`,
            url: img.url || img,
            data: img.data || img,
            mimeType: img.mimeType || 'image/png'
          }));
          handleBuild(false, data.prompt, prefilledImages, data.autoPush, data.projectName);
        }
      }
    } catch (e) {
      console.error('Failed to fetch prefill data', e);
    }
  };

  // Polling fallback for GitHub status when panel is open
  useEffect(() => {
    let interval: any;
    if (showGithubPanel && !githubConnected) {
      interval = setInterval(() => {
        checkGithubStatus();
      }, 3000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [showGithubPanel, githubConnected]);

  const handleOAuthMessage = (event: MessageEvent) => {
    // Relaxed origin check for reliability in various environments
    const origin = event.origin;
    if (!origin.includes('.run.app') && !origin.includes('localhost') && !origin.includes('googleusercontent.com')) {
      return;
    }

    if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
      console.log('OAuth Success message received from:', origin);
      const token = event.data.token;
      if (token) {
        localStorage.setItem('aura_build_github_token', token);
        setGithubToken(token);
      }
      checkGithubStatus(token);
    }

    // Handle external prefill via postMessage
    if (event.data?.type === 'AURA_PREFILL') {
      const { prompt: p, images: imgs, autoGenerate, projectName: name, autoPush } = event.data;
      if (name) setProjectName(name);
      if (p) setPrompt(p);
      if (imgs && Array.isArray(imgs)) {
        setImages(imgs.map((img: any, idx: number) => ({
          id: `msg-${idx}`,
          url: img.url || img,
          data: img.data || img,
          mimeType: img.mimeType || 'image/png'
        })));
      }
      if (autoGenerate) {
        const prefilledImages = imgs.map((img: any, idx: number) => ({
          id: `msg-${idx}`,
          url: img.url || img,
          data: img.data || img,
          mimeType: img.mimeType || 'image/png'
        }));
        handleBuild(false, p, prefilledImages, autoPush, name);
      }
    }
  };

  const checkGithubStatus = async (tokenOverride?: string) => {
    try {
      const token = tokenOverride || githubToken;
      const headers: any = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch('/api/auth/github/status', { 
        credentials: 'include',
        headers
      });
      const data = await res.json();
      setGithubConnected(data.connected);
      setSessionId(data.sessionId || '');
      if (data.connected) {
        fetchRepos(token);
      }
    } catch (e) {
      console.error('Failed to check GitHub status', e);
    }
  };

  const fetchRepos = async (tokenOverride?: string) => {
    try {
      const token = tokenOverride || githubToken;
      const headers: any = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const res = await fetch('/api/github/repos', { 
        credentials: 'include',
        headers
      });
      const data = await res.json();
      if (Array.isArray(data)) {
        setRepos(data);
        // Auto-select the preferred repo if it exists
        const preferredRepo = data.find(r => r.full_name === 'sherin34/ClientDemos');
        if (preferredRepo) {
          setSelectedRepo(preferredRepo.full_name);
        } else if (data.length > 0 && !selectedRepo) {
          setSelectedRepo(data[0].full_name);
        }
      }
    } catch (e) {
      console.error('Failed to fetch repos', e);
    }
  };

  const handleConnectGithub = async () => {
    try {
      // Send current origin to server so it can generate the correct redirect_uri
      const currentOrigin = window.location.origin;
      const res = await fetch(`/api/auth/github/url?redirect_uri=${encodeURIComponent(currentOrigin)}`, { credentials: 'include' });
      const data = await res.json();
      
      if (!res.ok || data.error) {
        alert(`Configuration Error: ${data.error || 'Failed to get auth URL'}. Please check your GITHUB_CLIENT_ID in Secrets.`);
        return;
      }
      
      console.log("Opening GitHub Auth URL:", data.url);
      const authWindow = window.open(data.url, 'github_oauth', 'width=600,height=700');
      
      if (!authWindow) {
        alert('Popup blocked! Please allow popups for this site to connect GitHub.');
      }
    } catch (e) {
      console.error('GitHub connection error:', e);
      alert('Failed to start GitHub connection. Check console for details.');
    }
  };

  const handlePushToGithub = async (contentOverride?: string, pathOverride?: string) => {
    const repoToUse = selectedRepo || 'sherin34/ClientDemos';
    const contentToPush = contentOverride || generatedHtml;
    const pathToPush = pathOverride || githubPath;

    if (!repoToUse || !contentToPush) {
      if (!contentOverride) alert('Please select a repository first.');
      return;
    }
    
    const [owner, repo] = repoToUse.split('/');
    setIsPushing(true);
    try {
      const headers: any = {
        'Content-Type': 'application/json'
      };
      if (githubToken) {
        headers['Authorization'] = `Bearer ${githubToken}`;
      }
      
      const res = await fetch('/api/github/push', {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          owner,
          repo,
          path: pathToPush,
          content: contentToPush,
          message: `Update from AuraBuild AI: ${prompt.substring(0, 50)}...`
        })
      });
      const data = await res.json();
      if (data.success) {
        if (!contentOverride) alert(`Successfully pushed to GitHub! View at: ${data.url}`);
        console.log(`Successfully pushed to GitHub: ${data.url}`);
      } else {
        throw new Error(data.error || 'Failed to push');
      }
    } catch (e: any) {
      console.error('Push error:', e);
      if (!contentOverride) alert(`Failed to push to GitHub: ${e.message}`);
    } finally {
      setIsPushing(false);
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>, isFollowUp: boolean = false) => {
    const files = e.target.files;
    if (!files) return;

    Array.from(files).forEach(file => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64String = reader.result as string;
        const newImage = {
          id: Math.random().toString(36).substr(2, 9),
          url: URL.createObjectURL(file),
          data: base64String,
          mimeType: file.type
        };
        if (isFollowUp) {
          setFollowUpImages(prev => [...prev, newImage]);
        } else {
          setImages(prev => [...prev, newImage]);
        }
      };
      reader.readAsDataURL(file);
    });
  };

  const removeImage = (id: string, isFollowUp: boolean = false) => {
    if (isFollowUp) {
      setFollowUpImages(prev => prev.filter(img => img.id !== id));
    } else {
      setImages(prev => prev.filter(img => img.id !== id));
    }
  };

  const handleBuild = async (isFollowUp: boolean = false, overridePrompt?: string, overrideImages?: UploadedImage[], autoPush: boolean = false, overrideProjectName?: string) => {
    const currentPrompt = overridePrompt || (isFollowUp ? followUpPrompt : prompt);
    const currentImages = overrideImages || (isFollowUp ? followUpImages : images);
    const currentProjectName = overrideProjectName || projectName;
    
    if (!currentPrompt.trim() && currentImages.length === 0) return;
    
    setIsGenerating(true);
    try {
      const result = await generateWebsite(
        currentPrompt || "Analyze the provided images and suggest/apply modifications to the website.", 
        currentImages.map(img => ({ data: img.data, mimeType: img.mimeType })),
        isFollowUp ? history : []
      );
      
      // Clean up the response if it contains markdown code blocks
      const cleanedHtml = result.text.replace(/```html\n?|```/g, '').trim();
      setGeneratedHtml(cleanedHtml);
      setHistory(result.history);
      setActiveTab('preview');

      // Save to history automatically on new build
      const newProject: Project = {
        id: currentProjectId || Math.random().toString(36).substr(2, 9),
        name: currentProjectName,
        timestamp: Date.now(),
        prompt: currentPrompt,
        images: currentImages,
        html: cleanedHtml,
        history: result.history
      };
      saveProjectToServer(newProject);

      // Auto-push to GitHub if requested
      if (autoPush) {
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        let folderName = '';
        if (currentProjectName.trim()) {
          folderName = currentProjectName.toLowerCase().replace(/[^a-z0-9]/g, '-');
        } else {
          const slug = currentPrompt.toLowerCase()
            .replace(/[^a-z0-9]/g, '-')
            .split('-')
            .filter(Boolean)
            .slice(0, 3)
            .join('-');
          folderName = slug ? `${slug}-${timestamp}` : `site-${timestamp}`;
        }
        const pushPath = `${folderName}/index.html`;
        handlePushToGithub(cleanedHtml, pushPath);
      }

      if (isFollowUp) {
        setFollowUpPrompt('');
        setFollowUpImages([]);
      }
    } catch (error: any) {
      console.error('Generation failed:', error);
      if (error.message === 'API_QUOTA_EXCEEDED') {
        alert('You have reached the Gemini API rate limit. Please wait a minute before trying again.');
      } else if (error.message === 'GEMINI_API_KEY_MISSING') {
        alert('Gemini API Key is missing. Please check your Secrets panel and ensure GEMINI_API_KEY is set. If you want to use a personal key, add a new secret named PERSONAL_GEMINI_API_KEY.');
      } else if (error.message === 'API_KEY_INVALID') {
        alert('The Gemini API Key is invalid. If "AI Studio Free Tier" fails, try creating a personal key at aistudio.google.com and adding it as a new secret named PERSONAL_GEMINI_API_KEY, then click "Apply Changes".');
      } else {
        alert(`Failed to generate website: ${error.message || 'Unknown error'}. Please try again.`);
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const downloadHtml = () => {
    if (!generatedHtml) return;
    const blob = new Blob([generatedHtml], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aura-build-website.html';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const openInNewTab = () => {
    if (!generatedHtml) return;
    const blob = new Blob([generatedHtml], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank');
  };

  const isDevUrl = window.location.href.includes('ais-dev');

  return (
    <div className="flex h-screen w-full bg-[#0A0A0B] overflow-hidden font-sans">
      {/* Left Sidebar: Controls */}
      <div className="w-[400px] flex-shrink-0 border-r border-white/10 flex flex-col bg-[#0F0F11] relative">
        {/* History Panel Overlay */}
        <AnimatePresence>
          {showHistoryPanel && (
            <motion.div
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="absolute inset-0 z-50 bg-[#0F0F11] flex flex-col"
            >
              <div className="p-6 border-b border-white/10 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-emerald-500/20 flex items-center justify-center">
                    <History className="w-4 h-4 text-emerald-400" />
                  </div>
                  <h2 className="text-lg font-bold">History</h2>
                </div>
                <button 
                  onClick={() => setShowHistoryPanel(false)}
                  className="p-2 hover:bg-white/5 rounded-full transition-colors text-white/40 hover:text-white/80"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              
              <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar">
                {isLoadingProjects ? (
                  <div className="flex flex-col items-center justify-center h-full text-white/20 gap-4 text-center p-8">
                    <Loader2 className="w-8 h-8 animate-spin text-emerald-500/50" />
                    <p className="text-xs font-bold uppercase tracking-widest">Syncing with cloud...</p>
                  </div>
                ) : projects.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-full text-white/20 gap-4 text-center p-8">
                    <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center">
                      <Clock className="w-8 h-8" />
                    </div>
                    <div>
                      <p className="text-sm font-bold uppercase tracking-widest mb-1">No history yet</p>
                      <p className="text-xs opacity-60">Your generated websites will appear here.</p>
                    </div>
                  </div>
                ) : (
                  projects.map((p) => (
                    <div 
                      key={p.id}
                      onClick={() => loadProject(p)}
                      className={cn(
                        "p-4 rounded-xl border transition-all cursor-pointer group relative",
                        currentProjectId === p.id 
                          ? "bg-emerald-500/10 border-emerald-500/50" 
                          : "bg-white/5 border-white/10 hover:border-white/20"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-bold text-white mb-1 truncate">
                            {p.name || 'Untitled Project'}
                          </p>
                          <p className="text-xs font-medium text-white/40 line-clamp-1 mb-2 leading-relaxed">
                            {p.prompt}
                          </p>
                          <div className="flex items-center gap-3">
                            <p className="text-[10px] text-white/30 flex items-center gap-1 uppercase tracking-wider font-bold">
                              <Clock className="w-3 h-3" />
                              {new Date(p.timestamp).toLocaleDateString()}
                            </p>
                            {p.images.length > 0 && (
                              <p className="text-[10px] text-white/30 flex items-center gap-1 uppercase tracking-wider font-bold">
                                <ImageIcon className="w-3 h-3" />
                                {p.images.length}
                              </p>
                            )}
                          </div>
                        </div>
                        <button 
                          onClick={(e) => deleteProject(p.id, e)}
                          className="p-2 text-white/20 hover:text-red-400 hover:bg-red-400/10 rounded-lg transition-all opacity-0 group-hover:opacity-100"
                          title="Delete"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="p-6 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Wand2 className="text-white w-6 h-6" />
            </div>
            <div>
              <h1 className="font-display font-bold text-xl tracking-tight">AuraBuild AI</h1>
              <p className="text-xs text-white/40 uppercase tracking-widest font-medium">Website Builder</p>
            </div>
          </div>
          <button 
            onClick={() => setShowHistoryPanel(true)}
            className="p-2.5 hover:bg-white/5 rounded-xl transition-all text-white/40 hover:text-white/80 border border-white/5 hover:border-white/10"
            title="View History"
          >
            <History className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-8">
          {!generatedHtml ? (
            <>
              {/* Project Name Input */}
              <div className="space-y-3">
                <label className="text-sm font-medium text-white/60 flex items-center gap-2">
                  <Layout className="w-4 h-4 text-blue-400" />
                  Project Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="e.g. My Awesome Portfolio"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all placeholder:text-white/20"
                />
              </div>

              {/* Initial Prompt Input */}
              <div className="space-y-3">
                <label className="text-sm font-medium text-white/60 flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-emerald-400" />
                  What are we building today?
                </label>
                <textarea
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  placeholder="e.g. A luxury travel agency landing page with a dark theme, featuring a hero section with a video background and a booking form..."
                  className="w-full h-40 bg-white/5 border border-white/10 rounded-2xl p-4 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all resize-none placeholder:text-white/20"
                />
              </div>

              {/* Image Upload */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-white/60 flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-blue-400" />
                    Reference Images
                  </label>
                  <span className="text-[10px] text-white/30 uppercase tracking-wider">{images.length} uploaded</span>
                </div>
                
                <div className="grid grid-cols-3 gap-2">
                  {images.map((img) => (
                    <div key={img.id} className="relative aspect-square rounded-lg overflow-hidden group border border-white/10">
                      <img src={img.url} alt="Uploaded" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                      <button 
                        onClick={() => removeImage(img.id)}
                        className="absolute top-1 right-1 p-1 bg-black/60 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  <button 
                    onClick={() => fileInputRef.current?.click()}
                    className="aspect-square rounded-lg border-2 border-dashed border-white/10 flex flex-col items-center justify-center gap-1 hover:bg-white/5 hover:border-white/20 transition-all text-white/40 hover:text-white/60"
                  >
                    <Plus className="w-5 h-5" />
                    <span className="text-[10px] uppercase font-bold">Add</span>
                  </button>
                </div>
                <input 
                  type="file" 
                  ref={fileInputRef} 
                  onChange={handleImageUpload} 
                  multiple 
                  accept="image/*" 
                  className="hidden" 
                />
              </div>
            </>
          ) : (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white/60 uppercase tracking-wider">Modifications</h3>
                <button 
                  onClick={() => {
                    if (confirm('Are you sure you want to start over? This will clear the current view, but your history will be preserved.')) {
                      setGeneratedHtml(null);
                      setHistory([]);
                      setPrompt('');
                      setImages([]);
                      setProjectName('');
                      setCurrentProjectId(null);
                    }
                  }}
                  className="text-[10px] font-bold text-white/20 hover:text-white/40 uppercase tracking-widest transition-colors"
                >
                  Start Over
                </button>
              </div>

              {/* Project Name Input (Editable) */}
              <div className="space-y-3">
                <label className="text-xs font-medium text-white/40 flex items-center gap-2">
                  <Layout className="w-3 h-3" />
                  Project Name
                </label>
                <input
                  type="text"
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  placeholder="Project Name"
                  className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all placeholder:text-white/20"
                />
              </div>

              {/* Follow-up Chat Interface */}
              <div className="space-y-4">
                <div className="p-4 rounded-2xl bg-white/5 border border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-white/40 flex items-center gap-2">
                      <MessageSquare className="w-3 h-3" />
                      Request changes
                    </label>
                    <button 
                      onClick={() => followUpFileInputRef.current?.click()}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-white/40 hover:text-white/60 transition-all"
                      title="Add screenshot or reference image"
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  
                  <textarea
                    value={followUpPrompt}
                    onChange={(e) => setFollowUpPrompt(e.target.value)}
                    placeholder="e.g. Fix the alignment in the hero section, or see this screenshot for the console error..."
                    className="w-full h-32 bg-transparent border-none p-0 text-sm focus:outline-none transition-all resize-none placeholder:text-white/20"
                  />

                  {/* Follow-up Images Preview */}
                  {followUpImages.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-white/5">
                      {followUpImages.map((img) => (
                        <div key={img.id} className="relative w-12 h-12 rounded-lg overflow-hidden group border border-white/10">
                          <img src={img.url} alt="Uploaded" className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                          <button 
                            onClick={() => removeImage(img.id, true)}
                            className="absolute top-0.5 right-0.5 p-0.5 bg-black/60 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <X className="w-2 h-2" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <input 
                    type="file" 
                    ref={followUpFileInputRef} 
                    onChange={(e) => handleImageUpload(e, true)} 
                    multiple 
                    accept="image/*" 
                    className="hidden" 
                  />

                  <button
                    onClick={() => handleBuild(true)}
                    disabled={isGenerating || (!followUpPrompt.trim() && followUpImages.length === 0)}
                    className={cn(
                      "w-full py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all",
                      isGenerating || (!followUpPrompt.trim() && followUpImages.length === 0)
                        ? "bg-white/5 text-white/20 cursor-not-allowed" 
                        : "bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20"
                    )}
                  >
                    {isGenerating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    Apply Changes
                  </button>
                </div>

                {/* History Summary */}
                <div className="space-y-2">
                  <p className="text-[10px] font-bold text-white/20 uppercase tracking-widest">Chat History</p>
                  <div className="space-y-2 max-h-[200px] overflow-y-auto custom-scrollbar pr-2">
                    {history.filter(h => h.role === 'user').map((h, i) => (
                      <div key={i} className="p-3 rounded-xl bg-white/5 border border-white/5 text-xs text-white/60">
                        {h.parts[0].text}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Tips */}
          <div className="p-4 rounded-2xl bg-emerald-500/5 border border-emerald-500/10">
            <h4 className="text-xs font-bold text-emerald-400 uppercase tracking-wider mb-2">Pro Tip</h4>
            <p className="text-xs text-white/50 leading-relaxed">
              {!generatedHtml 
                ? "Be specific about sections (Hero, Features, Pricing, Footer) and the overall mood (Minimal, Brutalist, Corporate)."
                : "You can ask for specific CSS changes, content updates, or adding entire new components."}
            </p>
          </div>
        </div>

        {!generatedHtml && (
          <div className="p-6 border-t border-white/10">
            <button
              onClick={() => handleBuild(false)}
              disabled={isGenerating || !prompt.trim()}
              className={cn(
                "w-full py-4 rounded-2xl font-display font-bold text-sm flex items-center justify-center gap-2 transition-all",
                isGenerating 
                  ? "bg-white/5 text-white/40 cursor-not-allowed" 
                  : "bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20 active:scale-[0.98]"
              )}
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Generating Magic...
                </>
              ) : (
                <>
                  <Wand2 className="w-5 h-5" />
                  Build Website
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Right Content: Preview/Code */}
      <div className="flex-1 flex flex-col bg-[#050505]">
        {/* Toolbar */}
        <div className="h-16 border-b border-white/10 flex items-center justify-between px-6">
          <div className="flex items-center gap-4">
            <div className="flex bg-white/5 p-1 rounded-xl border border-white/10">
              <button 
                onClick={() => setActiveTab('preview')}
                className={cn(
                  "px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all",
                  activeTab === 'preview' ? "bg-white/10 text-white" : "text-white/40 hover:text-white/60"
                )}
              >
                <Eye className="w-3.5 h-3.5" />
                Preview
              </button>
              <button 
                onClick={() => setActiveTab('code')}
                className={cn(
                  "px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-2 transition-all",
                  activeTab === 'code' ? "bg-white/10 text-white" : "text-white/40 hover:text-white/60"
                )}
              >
                <Code className="w-3.5 h-3.5" />
                Code
              </button>
            </div>

            {activeTab === 'preview' && generatedHtml && (
              <div className="flex items-center gap-1 bg-white/5 p-1 rounded-xl border border-white/10 ml-4">
                <button 
                  onClick={() => setViewMode('desktop')}
                  className={cn("p-1.5 rounded-lg transition-all", viewMode === 'desktop' ? "bg-white/10 text-white" : "text-white/30")}
                >
                  <Monitor className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => setViewMode('tablet')}
                  className={cn("p-1.5 rounded-lg transition-all", viewMode === 'tablet' ? "bg-white/10 text-white" : "text-white/30")}
                >
                  <Tablet className="w-4 h-4" />
                </button>
                <button 
                  onClick={() => setViewMode('mobile')}
                  className={cn("p-1.5 rounded-lg transition-all", viewMode === 'mobile' ? "bg-white/10 text-white" : "text-white/30")}
                >
                  <Smartphone className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            {generatedHtml && (
              <>
                <button
                  onClick={() => {
                    const newProject: Project = {
                      id: currentProjectId || Math.random().toString(36).substr(2, 9),
                      name: projectName,
                      timestamp: Date.now(),
                      prompt,
                      images,
                      html: generatedHtml,
                      history
                    };
                    saveProjectToServer(newProject);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-400 flex items-center gap-2 hover:bg-emerald-500/20 transition-all"
                  title="Save to Cloud"
                >
                  <Save className="w-4 h-4" />
                  Save to Cloud
                </button>
                <button 
                  onClick={() => setShowGithubPanel(!showGithubPanel)}
                  className={cn(
                    "px-4 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 transition-all",
                    showGithubPanel 
                      ? "bg-white/10 border-white/20 text-white" 
                      : "bg-white/5 border-white/10 text-white/60 hover:bg-white/10"
                  )}
                >
                  <Github className="w-4 h-4" />
                  GitHub
                </button>
                <button 
                  onClick={openInNewTab}
                  className="px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-xs font-bold flex items-center gap-2 hover:bg-white/10 transition-all"
                >
                  <ExternalLink className="w-4 h-4" />
                  Open in New Tab
                </button>
                <button 
                  onClick={downloadHtml}
                  className="px-4 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs font-bold text-emerald-400 flex items-center gap-2 hover:bg-emerald-500/20 transition-all"
                >
                  <Download className="w-4 h-4" />
                  Export HTML
                </button>
              </>
            )}
          </div>
        </div>

        {/* Viewport Area */}
        <div className="flex-1 overflow-hidden relative flex items-center justify-center bg-[#0A0A0B] p-8">
          {/* GitHub Push Panel Overlay */}
          <AnimatePresence>
            {showGithubPanel && generatedHtml && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowGithubPanel(false)}
                className="absolute inset-0 z-40 bg-black/60 backdrop-blur-sm"
              />
            )}
          </AnimatePresence>

          {/* GitHub Push Panel */}
          <AnimatePresence>
            {showGithubPanel && generatedHtml && (
              <motion.div
                initial={{ opacity: 0, y: -20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -20, scale: 0.95 }}
                className="absolute top-4 right-4 z-50 w-80 glass-panel rounded-2xl p-6 shadow-2xl"
              >
                <div className="flex items-center justify-between mb-6">
                  <h3 className="text-sm font-bold flex items-center gap-2 text-white">
                    <Github className="w-4 h-4" />
                    Push to GitHub
                  </h3>
                  <button onClick={() => setShowGithubPanel(false)} className="text-white/60 hover:text-white">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                  {!githubConnected ? (
                    <div className="space-y-4">
                      <p className="text-xs text-white/80 leading-relaxed">
                        Connect your GitHub account to push your generated websites directly to your repositories.
                      </p>
                      
                      {isDevUrl && (
                        <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/20 space-y-2">
                          <p className="text-[10px] font-bold text-red-500 uppercase tracking-widest">⚠️ URL Mismatch</p>
                          <p className="text-[10px] text-white/60 leading-relaxed">
                            You are currently on the <b>Dev URL</b>, but GitHub is configured for the <b>Shared URL</b>. Sessions will not sync between them.
                          </p>
                          <button 
                            onClick={() => window.open('https://ais-pre-3lsdj35xxt63euxj3f4eh6-324945127711.asia-east1.run.app', '_blank')}
                            className="w-full py-2 bg-red-500/20 hover:bg-red-500/30 text-red-500 text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all"
                          >
                            Switch to Shared URL
                          </button>
                        </div>
                      )}

                      <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 space-y-2">
                        <p className="text-[10px] font-bold text-amber-400 uppercase tracking-widest">Required Setup</p>
                        <p className="text-[10px] text-white leading-relaxed">
                          1. Ensure your <b>APP_URL</b> secret is set to the <b>Shared App URL</b>.
                        </p>
                        <p className="text-[10px] text-white leading-relaxed">
                          2. In GitHub, set your <b>Authorization callback URL</b> to:
                        </p>
                        <code className="block p-2 bg-black/60 rounded text-[10px] font-mono text-emerald-400 break-all select-all border border-emerald-500/20">
                          https://ais-pre-3lsdj35xxt63euxj3f4eh6-324945127711.asia-east1.run.app/api/auth/github/callback
                        </code>
                        <p className="text-[9px] text-amber-400 italic leading-tight">
                          Note: GitHub requires an exact match. Always use the <b>Shared URL</b> (ais-pre-...) for the callback.
                        </p>
                      </div>

                      <div className="flex flex-col gap-2">
                        <button
                          onClick={handleConnectGithub}
                          className="w-full py-3 rounded-xl bg-white text-black font-bold text-xs flex items-center justify-center gap-2 hover:bg-white/90 transition-all"
                        >
                          <Github className="w-4 h-4" />
                          Connect GitHub
                        </button>
                        <button
                          onClick={() => {
                            checkGithubStatus();
                            fetchRepos();
                          }}
                          className="w-full py-2 text-[10px] font-bold text-white/60 hover:text-white uppercase tracking-widest transition-colors flex items-center justify-center gap-2"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Refresh Connection Status
                        </button>
                        
                        {/* Troubleshooting */}
                        <div className="mt-4 pt-4 border-t border-white/10 space-y-2">
                          <p className="text-[10px] font-bold text-white/40 uppercase tracking-widest">Connection Issues?</p>
                          <p className="text-[9px] text-white/60 leading-relaxed italic">
                            If it says "Successful" but doesn't connect, your browser might be blocking cookies in the iframe.
                          </p>
                          {sessionId && (
                            <p className="text-[8px] text-white/20 uppercase tracking-widest font-mono">
                              Session ID: ...{sessionId}
                            </p>
                          )}
                          <button
                            onClick={() => window.open(window.location.href, '_blank')}
                            className="w-full py-2 bg-white/5 hover:bg-white/10 text-white/80 text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2"
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open App in New Tab
                          </button>
                          <button
                            onClick={async () => {
                              if (confirm('This will clear your current session and GitHub connection. Continue?')) {
                                await fetch('/api/auth/github/logout', { method: 'POST', credentials: 'include' });
                                localStorage.removeItem('aura_build_generated_html');
                                localStorage.removeItem('aura_build_github_token');
                                setGithubToken(null);
                                window.location.reload();
                              }
                            }}
                            className="w-full py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Reset Session & App
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="flex items-center justify-between mb-2">
                        <div className="flex items-center gap-2 text-emerald-400">
                          <CheckCircle2 className="w-4 h-4" />
                          <span className="text-xs font-bold uppercase tracking-widest">Connected</span>
                        </div>
                        <button
                          onClick={async () => {
                            await fetch('/api/auth/github/logout', { method: 'POST', credentials: 'include' });
                            localStorage.removeItem('aura_build_github_token');
                            setGithubToken(null);
                            setGithubConnected(false);
                          }}
                          className="text-[10px] text-white/40 hover:text-red-400 uppercase tracking-widest font-bold transition-colors"
                        >
                          Disconnect
                        </button>
                      </div>

                      {githubToken && (
                        <div className="p-3 bg-white/5 border border-white/10 rounded-xl space-y-2">
                          <div className="flex items-center justify-between">
                            <label className="text-[10px] font-bold text-white/80 uppercase tracking-widest">Your API Token</label>
                            <button 
                              onClick={() => {
                                navigator.clipboard.writeText(githubToken);
                                alert('Token copied to clipboard!');
                              }}
                              className="text-[10px] text-emerald-400 hover:text-emerald-300 uppercase tracking-widest font-bold transition-colors"
                            >
                              Copy
                            </button>
                          </div>
                          <p className="text-[9px] text-white/40 leading-relaxed italic">
                            Use this token in the <code className="bg-black/50 px-1 py-0.5 rounded text-emerald-400">/api/build-and-deploy</code> endpoint.
                          </p>
                          <input 
                            type="password" 
                            value={githubToken} 
                            readOnly 
                            className="w-full bg-black/50 border border-white/10 rounded-lg p-2 text-xs text-white/60 font-mono focus:outline-none"
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        <label className="text-[10px] font-bold text-white/80 uppercase tracking-widest">Select Repository</label>
                        <select
                          value={selectedRepo}
                          onChange={(e) => setSelectedRepo(e.target.value)}
                          className="w-full bg-white/5 border border-white/20 rounded-xl p-3 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        >
                          <option value="" className="bg-[#0F0F11]">Choose a repo...</option>
                          <option value="sherin34/ClientDemos" className="bg-[#0F0F11]">sherin34/ClientDemos (Default)</option>
                          {repos.filter(r => r.full_name !== 'sherin34/ClientDemos').map(repo => (
                            <option key={repo.id} value={repo.full_name} className="bg-[#0F0F11]">
                              {repo.full_name}
                            </option>
                          ))}
                        </select>
                      </div>

                    <div className="space-y-2">
                      <label className="text-[10px] font-bold text-white/80 uppercase tracking-widest">File Path</label>
                      <input
                        type="text"
                        value={githubPath}
                        onChange={(e) => setGithubPath(e.target.value)}
                        placeholder="e.g. index.html or sites/my-site.html"
                        className="w-full bg-white/5 border border-white/20 rounded-xl p-3 text-xs text-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>

                    <button
                      onClick={() => handlePushToGithub()}
                      disabled={isPushing || !selectedRepo}
                      className={cn(
                        "w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all",
                        isPushing || !selectedRepo
                          ? "bg-white/5 text-white/60 cursor-not-allowed"
                          : "bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20"
                      )}
                    >
                      {isPushing ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      Push Changes
                    </button>

                    <button 
                      onClick={async () => {
                        await fetch('/api/auth/github/logout', { method: 'POST', credentials: 'include' });
                        checkGithubStatus();
                      }}
                      className="w-full py-2 text-[10px] font-bold text-white/60 hover:text-white uppercase tracking-widest transition-colors"
                    >
                      Disconnect Account
                    </button>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            {!generatedHtml && !isGenerating ? (
              <motion.div 
                key="empty"
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="max-w-md text-center space-y-6"
              >
                <div className="w-20 h-20 rounded-3xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center mx-auto">
                  <Layout className="w-10 h-10 text-emerald-500" />
                </div>
                <div className="space-y-2">
                  <h2 className="text-2xl font-display font-bold">Ready to create?</h2>
                  <p className="text-white/40 text-sm leading-relaxed">
                    Enter your requirements on the left and watch AuraBuild AI craft a professional website in seconds.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  {['SaaS Landing', 'Portfolio', 'Agency', 'E-commerce'].map(tag => (
                    <span key={tag} className="px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[10px] font-bold uppercase tracking-wider text-white/40">
                      {tag}
                    </span>
                  ))}
                </div>
              </motion.div>
            ) : isGenerating ? (
              <motion.div 
                key="generating"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col items-center gap-6"
              >
                <div className="relative">
                  <div className="w-24 h-24 rounded-full border-2 border-emerald-500/20 border-t-emerald-500 animate-spin" />
                  <Wand2 className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-8 h-8 text-emerald-500 animate-pulse" />
                </div>
                <div className="text-center space-y-2">
                  <h3 className="text-lg font-display font-bold">
                    {history.length > 0 ? 'Applying modifications...' : 'Crafting your vision...'}
                  </h3>
                  <p className="text-white/40 text-sm animate-pulse">Gemini is writing code, designing layouts, and optimizing assets.</p>
                </div>
              </motion.div>
            ) : (
              <motion.div 
                key={activeTab + (generatedHtml ? 'has-content' : 'no-content')}
                initial={{ opacity: 0, scale: 0.98 }}
                animate={{ opacity: 1, scale: 1 }}
                className="w-full h-full flex items-center justify-center"
              >
                {activeTab === 'preview' ? (
                  <div 
                    className={cn(
                      "bg-white rounded-2xl shadow-2xl overflow-hidden transition-all duration-500 ease-in-out",
                      viewMode === 'desktop' && "w-full h-full",
                      viewMode === 'tablet' && "w-[768px] h-[90%]",
                      viewMode === 'mobile' && "w-[375px] h-[80%]"
                    )}
                  >
                    <iframe
                      ref={iframeRef}
                      title="Preview"
                      srcDoc={generatedHtml || ''}
                      className="w-full h-full border-none"
                    />
                  </div>
                ) : (
                  <div className="w-full h-full bg-[#0F0F11] rounded-2xl border border-white/10 overflow-hidden flex flex-col">
                    <div className="p-4 border-b border-white/10 flex items-center justify-between bg-white/5">
                      <span className="text-xs font-mono text-white/40">aura-build-website.html</span>
                      <button 
                        onClick={() => {
                          navigator.clipboard.writeText(generatedHtml || '');
                          alert('Code copied to clipboard!');
                        }}
                        className="text-[10px] font-bold uppercase tracking-widest text-emerald-400 hover:text-emerald-300 transition-colors"
                      >
                        Copy Code
                      </button>
                    </div>
                    <pre className="flex-1 p-6 overflow-auto custom-scrollbar font-mono text-sm text-white/70 leading-relaxed">
                      {generatedHtml}
                    </pre>
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
