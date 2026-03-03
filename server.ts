import express from "express";
import session from "express-session";
import axios from "axios";
import { createServer as createViteServer } from "vite";
import dotenv from "dotenv";
import path from "path";
import fs from "fs";
import { GoogleGenAI } from "@google/genai";
import { v4 as uuidv4 } from "uuid";
import cors from "cors";

dotenv.config();

const app = express();
const PORT = 3000;

const allowedOrigins = [
  'http://localhost:3000',
  'http://brandpenworks.free.nf',
  'https://brandpenworks.free.nf'
];

app.use(cors({
  origin: function (origin, callback) {
    // Allow all origins for now to prevent CORS issues
    callback(null, true);
  },
  methods: ['GET', 'POST', 'OPTIONS', 'PUT', 'DELETE'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true
}));

// In-memory store for prefilled data (simple TTL would be better but for now just a Map)
const prefillStore = new Map<string, any>();

// Server-side project storage
const PROJECTS_FILE = path.join(process.cwd(), "projects.json");

function readProjects() {
  try {
    if (fs.existsSync(PROJECTS_FILE)) {
      const data = fs.readFileSync(PROJECTS_FILE, "utf8");
      return JSON.parse(data);
    }
  } catch (e) {
    console.error("Error reading projects file:", e);
  }
  return [];
}

function saveProjects(projects: any[]) {
  try {
    fs.writeFileSync(PROJECTS_FILE, JSON.stringify(projects, null, 2));
  } catch (e) {
    console.error("Error saving projects file:", e);
  }
}

app.set('trust proxy', 1); // Trust the AI Studio proxy
app.use(express.json({ limit: '50mb' }));

// Session configuration for iframe context
app.use(session({
  secret: process.env.SESSION_SECRET || "aura-build-secret",
  resave: true,
  saveUninitialized: true,
  proxy: true, // Required for secure cookies behind a proxy
  name: 'aura-build-session',
  cookie: {
    secure: true,      // Required for SameSite=None
    sameSite: 'none',  // Required for cross-origin iframe
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000 // 24 hours
  }
}));

// Debug middleware
app.use((req, res, next) => {
  if (req.url.startsWith('/api/auth')) {
    console.log(`[Auth Debug] ${req.method} ${req.url} - SessionID: ${req.sessionID} - HasToken: ${!!(req.session as any).githubToken}`);
  }
  next();
});

// GitHub OAuth Routes
app.get("/api/auth/github/url", (req, res) => {
  // We prioritize APP_URL from Secrets because that's what should be registered in GitHub
  const baseUrl = process.env.APP_URL?.replace(/\/$/, "");
  
  if (!baseUrl || baseUrl === "MY_APP_URL" || baseUrl.includes("ais-dev")) {
    // If APP_URL is missing or looks like a Dev URL, we might have issues.
    // However, we'll try to use it if it's all we have.
    console.warn("Warning: APP_URL is missing or set to a Dev URL. GitHub OAuth may fail if not matched exactly in GitHub settings.");
  }
  
  const finalBaseUrl = baseUrl || (req.query.redirect_uri as string);
  
  if (!finalBaseUrl) {
    return res.status(500).json({ error: "APP_URL environment variable is not set in Secrets." });
  }
  
  const origin = new URL(finalBaseUrl).origin;
  const redirectUri = `${origin}/api/auth/github/callback`;
  
  console.log("Generating GitHub Auth URL. Using Redirect URI:", redirectUri);
  
  const params = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID || "",
    redirect_uri: redirectUri,
    scope: "repo,user",
    state: Math.random().toString(36).substring(7),
  });
  res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}` });
});

// Helper to get GitHub token from session or header
const getGithubToken = (req: express.Request) => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7);
  }
  return (req.session as any).githubToken;
};

app.get("/api/auth/github/callback", async (req, res) => {
  const { code } = req.query;
  // Use APP_URL from Secrets, or fallback to the current host
  const baseUrl = process.env.APP_URL?.replace(/\/$/, "") || `${req.protocol}://${req.get('host')}`;
  const redirectUri = `${baseUrl}/api/auth/github/callback`;

  console.log("GitHub Callback. Code received. Redirect URI:", redirectUri);
  try {
    const response = await axios.post("https://github.com/login/oauth/access_token", {
      client_id: process.env.GITHUB_CLIENT_ID,
      client_secret: process.env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }, {
      headers: { Accept: "application/json" }
    });

    if (response.data.access_token) {
      const token = response.data.access_token;
      console.log("[Auth Debug] Token received. Sending to opener.");
      
      res.send(`
        <html>
          <body style="font-family: sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; background: #0F0F11; color: white;">
            <div style="text-align: center;">
              <h2 style="color: #10b981;">✓ Authentication Successful</h2>
              <p style="opacity: 0.6;">This window will close in 2 seconds...</p>
              <script>
                // Send message immediately
                if (window.opener) {
                  try {
                    window.opener.postMessage({ 
                      type: 'OAUTH_AUTH_SUCCESS',
                      token: '${token}'
                    }, '*');
                  } catch (e) {
                    console.error('postMessage failed:', e);
                  }
                }
                
                setTimeout(() => {
                  if (window.opener) {
                    window.close();
                  } else {
                    window.location.href = '/';
                  }
                }, 2000);
              </script>
              <div style="margin-top: 20px;">
                <p style="font-size: 12px; opacity: 0.4;">If this window doesn't close, you can close it manually and refresh the main app.</p>
              </div>
            </div>
          </body>
        </html>
      `);
    } else {
      res.status(400).send(`Failed to get access token: ${response.data.error_description || 'Unknown error'}`);
    }
  } catch (error: any) {
    console.error("GitHub OAuth error:", error.response?.data || error.message);
    res.status(500).send("Internal Server Error during GitHub authentication");
  }
});

app.get("/api/auth/github/status", (req, res) => {
  const token = getGithubToken(req);
  console.log(`[Auth Debug] Status check - SessionID: ${req.sessionID} - HasToken: ${!!token}`);
  res.json({ 
    connected: !!token,
    sessionId: req.sessionID.slice(-4)
  });
});

app.post("/api/auth/github/logout", (req, res) => {
  (req.session as any).githubToken = null;
  res.json({ success: true });
});

// Prefill API
app.post("/api/prefill", (req, res) => {
  const { prompt, images, autoGenerate, projectName, autoPush } = req.body;
  const id = uuidv4();
  
  prefillStore.set(id, {
    prompt,
    images: images || [],
    autoGenerate: !!autoGenerate,
    projectName: projectName || '',
    autoPush: !!autoPush,
    createdAt: Date.now()
  });

  // Cleanup old entries (older than 1 hour)
  const oneHourAgo = Date.now() - (60 * 60 * 1000);
  for (const [key, value] of prefillStore.entries()) {
    if (value.createdAt < oneHourAgo) {
      prefillStore.delete(key);
    }
  }

  res.json({ id, url: `/prefill/${id}` });
});

app.get("/api/prefill/:id", (req, res) => {
  const data = prefillStore.get(req.params.id);
  if (!data) {
    return res.status(404).json({ error: "Prefill data not found or expired" });
  }
  res.json(data);
});

// Projects API
app.get("/api/projects", (req, res) => {
  const projects = readProjects();
  res.json(projects);
});

app.post("/api/projects", (req, res) => {
  const project = req.body;
  if (!project.id) {
    project.id = uuidv4();
  }
  project.timestamp = Date.now();
  
  let projects = readProjects();
  const existingIndex = projects.findIndex((p: any) => p.id === project.id);
  
  if (existingIndex >= 0) {
    projects[existingIndex] = project;
  } else {
    projects.unshift(project);
  }
  
  saveProjects(projects);
  res.json(project);
});

app.delete("/api/projects/:id", (req, res) => {
  let projects = readProjects();
  projects = projects.filter((p: any) => p.id !== req.params.id);
  saveProjects(projects);
  res.json({ success: true });
});

// GitHub API Proxy Routes
app.get("/api/github/repos", async (req, res) => {
  const token = getGithubToken(req);
  if (!token) return res.status(401).json({ error: "Not connected to GitHub" });

  try {
    const response = await axios.get("https://api.github.com/user/repos?per_page=100&sort=updated", {
      headers: { Authorization: `token ${token}` }
    });
    res.json(response.data);
  } catch (error) {
    res.status(500).json({ error: "Failed to fetch repositories" });
  }
});

const SYSTEM_INSTRUCTION = `You are a world-class senior web designer and developer. 
Your task is to generate or modify a complete, single-file HTML website based on the user's requirements and provided images.

RULES:
1. Use Tailwind CSS via CDN: <script src="https://cdn.tailwindcss.com"></script>
2. Use Google Fonts if needed.
3. Use Lucide Icons via CDN if needed: <script src="https://unpkg.com/lucide@latest"></script>
4. The output MUST be a complete HTML document starting with <!DOCTYPE html>.
5. Ensure the design is modern, responsive, and high-quality.
6. If images are provided, use them appropriately in the design.
7. Do not include any explanations. ONLY output the HTML code.
8. Make sure to include a script to initialize lucide icons: <script>lucide.createIcons();</script> at the end of the body.
9. Use high-quality placeholders from Unsplash (via picsum.photos) if the user didn't provide enough specific images.
10. The website should feel "crafted" with good typography, spacing, and subtle animations.
11. If you are modifying an existing website, keep the existing structure and content unless asked to change it.
`;

app.post("/api/generate", async (req, res) => {
  const { prompt, images, history } = req.body;
  // Prioritize personal key if provided, fallback to default
  const apiKey = process.env.PERSONAL_GEMINI_API_KEY || process.env.GEMINI_API_KEY;

  if (!apiKey || apiKey.length < 5) {
    return res.status(500).json({ 
      error: "GEMINI_API_KEY_MISSING",
      details: "The Gemini API Key is missing. Please ensure GEMINI_API_KEY is set in Secrets."
    });
  }

  const ai = new GoogleGenAI({ apiKey });
  
  const imageParts = images.map((img: any) => ({
    inlineData: {
      data: img.data.split(',')[1],
      mimeType: img.mimeType
    }
  }));

  const chat = ai.chats.create({
    model: "gemini-3-flash-preview",
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      temperature: 0.7,
    },
    history: history || []
  });

  try {
    const response = await chat.sendMessage({
      message: [
        { text: prompt },
        ...imageParts
      ]
    });

    const newHistory = await chat.getHistory();
    res.json({
      text: response.text || "",
      history: newHistory
    });
  } catch (error: any) {
    console.error("Gemini Generation error:", error.message);
    if (error.message?.includes("429") || error.status === 429) {
      res.status(429).json({ error: "API_QUOTA_EXCEEDED" });
    } else if (error.message?.includes("API key not valid")) {
      res.status(400).json({ error: "API_KEY_INVALID" });
    } else {
      res.status(500).json({ error: error.message || "Failed to generate website" });
    }
  }
});

app.post(["/api/build-and-deploy", "/api/build-and-deploy/"], async (req, res) => {
  const { prompt, images = [], projectName, githubToken, repo } = req.body;

  if (!prompt) return res.status(400).json({ error: "Prompt is required" });
  if (!githubToken) return res.status(400).json({ error: "GitHub token is required" });
  if (!repo) return res.status(400).json({ error: "Repository is required (e.g., owner/repo)" });

  const apiKey = process.env.PERSONAL_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.length < 5) {
    return res.status(500).json({ error: "GEMINI_API_KEY_MISSING" });
  }

  try {
    // 1. Generate Website
    const ai = new GoogleGenAI({ apiKey });
    
    const imageParts = images.map((img: any) => ({
      inlineData: {
        data: img.data.split(',')[1] || img.data,
        mimeType: img.mimeType || 'image/png'
      }
    }));

    const chat = ai.chats.create({
      model: "gemini-3-flash-preview",
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.7,
      }
    });

    const response = await chat.sendMessage({
      message: [
        { text: prompt },
        ...imageParts
      ]
    });

    const rawHtml = response.text || "";
    const cleanedHtml = rawHtml.replace(/```html\n?|```/g, '').trim();

    if (!cleanedHtml) {
      throw new Error("Failed to generate HTML content");
    }

    const newHistory = await chat.getHistory();

    // 2. Determine Folder Path
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    let folderName = '';
    if (projectName && projectName.trim()) {
      folderName = projectName.toLowerCase().replace(/[^a-z0-9]/g, '-');
    } else {
      const slug = prompt.toLowerCase()
        .replace(/[^a-z0-9]/g, '-')
        .split('-')
        .filter(Boolean)
        .slice(0, 3)
        .join('-');
      folderName = slug ? `${slug}-${timestamp}` : `site-${timestamp}`;
    }
    const pushPath = `${folderName}/index.html`;

    // 3. Push to GitHub
    const [owner, repoName] = repo.split('/');
    
    let sha: string | undefined;
    try {
      const getFile = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/${pushPath}`, {
        headers: { Authorization: `token ${githubToken}` }
      });
      sha = getFile.data.sha;
    } catch (e: any) {
      if (e.response?.status !== 404) {
        throw new Error(`Failed to check existing file: ${e.message}`);
      }
    }

    const contentEncoded = Buffer.from(cleanedHtml).toString('base64');
    
    const pushResponse = await axios.put(
      `https://api.github.com/repos/${owner}/${repoName}/contents/${pushPath}`,
      {
        message: `Auto-deploy from AuraBuild AI: ${projectName || 'New Site'}`,
        content: contentEncoded,
        ...(sha && { sha })
      },
      {
        headers: { Authorization: `token ${githubToken}` }
      }
    );

    // 4. Save to History (projects.json)
    const newProject = {
      id: uuidv4(),
      name: projectName || folderName,
      timestamp: Date.now(),
      prompt: prompt,
      images: images,
      html: cleanedHtml,
      history: newHistory || []
    };
    
    const projects = readProjects();
    projects.unshift(newProject);
    saveProjects(projects);

    // 4.5 Sync History to GitHub
    try {
      const historyPath = '.aurabuild/history.json';
      let historySha: string | undefined;
      try {
        const getHistoryFile = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/${historyPath}`, {
          headers: { Authorization: `token ${githubToken}` }
        });
        historySha = getHistoryFile.data.sha;
      } catch (e: any) {
        if (e.response?.status !== 404) console.error("Error checking history file:", e.message);
      }

      const historyEncoded = Buffer.from(JSON.stringify(projects, null, 2)).toString('base64');
      await axios.put(
        `https://api.github.com/repos/${owner}/${repoName}/contents/${historyPath}`,
        {
          message: "Update AuraBuild history from API",
          content: historyEncoded,
          ...(historySha && { sha: historySha })
        },
        {
          headers: { Authorization: `token ${githubToken}` }
        }
      );
    } catch (e: any) {
      console.error("Failed to sync history to GitHub during build-and-deploy:", e.message);
      // Don't fail the whole request if just history sync fails
    }

    // 5. Return Success URL
    const pagesUrl = `https://${owner}.github.io/${repoName}/${folderName}/`;

    res.json({
      success: true,
      message: "Website generated and deployed successfully",
      url: pagesUrl,
      githubUrl: pushResponse.data.content.html_url,
      projectId: newProject.id
    });

  } catch (error: any) {
    console.error("Build and Deploy error:", error.response?.data || error.message);
    res.status(500).json({ 
      error: "Failed to build and deploy", 
      details: error.response?.data?.message || error.message 
    });
  }
});

app.post(["/api/modify-and-deploy", "/api/modify-and-deploy/"], async (req, res) => {
  const { prompt, images = [], githubUrl, url, projectId, githubToken, repo } = req.body;

  if (!prompt) return res.status(400).json({ error: "Prompt is required" });
  if (!githubToken) return res.status(400).json({ error: "GitHub token is required" });
  if (!repo) return res.status(400).json({ error: "Repository is required (e.g., owner/repo)" });
  if (!githubUrl && !url && !projectId) {
    return res.status(400).json({ error: "One of githubUrl, url, or projectId is required to identify the site to modify" });
  }

  const apiKey = process.env.PERSONAL_GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.length < 5) {
    return res.status(500).json({ error: "GEMINI_API_KEY_MISSING" });
  }

  try {
    const [owner, repoName] = repo.split('/');
    let targetPath = "";
    
    // 1. Determine the path from URL variations
    if (githubUrl) {
      // e.g. https://github.com/sherin34/ClientDemos/blob/main/site-xxx/index.html -> site-xxx/index.html
      const match = githubUrl.match(/blob\/[^\/]+\/(.+)$/);
      if (match) targetPath = match[1];
    } else if (url) {
      // e.g. https://sherin34.github.io/ClientDemos/site-xxx/ -> site-xxx/index.html
      const urlObj = new URL(url);
      const pathParts = urlObj.pathname.split('/').filter(Boolean);
      // Remove the repo name from the path if it's there (typical for gh-pages)
      if (pathParts[0] === repoName) {
        pathParts.shift();
      }
      let folderPath = pathParts.join('/');
      if (!folderPath.endsWith('index.html')) {
        targetPath = folderPath ? `${folderPath}/index.html` : 'index.html';
      } else {
        targetPath = folderPath;
      }
    }
    
    // Fallback: If we couldn't parse path but have projectId, try to find it in history
    let existingProject: any = null;
    let projects = readProjects();
    
    if (projectId) {
      existingProject = projects.find((p: any) => p.id === projectId);
    }
    
    if (!targetPath && !existingProject) {
      throw new Error("Could not determine the file path to modify. Please provide a valid githubUrl.");
    }

    // 2. Fetch Existing File from GitHub
    let sha: string;
    let existingHtml = "";
    
    try {
      // If we don't have targetPath yet, we must have found it in history, but we still need the path to update GitHub.
      // This is a complex case if we only have projectId but no github data. 
      // Ideally, the user passes githubUrl. We'll proceed assuming targetPath is found.
      if (!targetPath) {
         throw new Error("Target file path could not be parsed from the provided URLs.");
      }

      const getFile = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/${targetPath}`, {
        headers: { Authorization: `token ${githubToken}` }
      });
      sha = getFile.data.sha;
      existingHtml = Buffer.from(getFile.data.content, 'base64').toString('utf8');
    } catch (e: any) {
      if (e.response?.status === 404) {
        throw new Error(`File not found on GitHub at path: ${targetPath}`);
      }
      throw new Error(`Failed to fetch existing file: ${e.message}`);
    }

    // Try to find history if we didn't use projectId to find it originally
    if (!existingProject && projects.length > 0) {
      // Rough heuristic: find project whose HTML matches (or is very close)
      existingProject = projects.find((p: any) => p.html && existingHtml.includes(p.html.substring(0, 100)));
    }

    // 3. Modify with Gemini
    const ai = new GoogleGenAI({ apiKey });
    
    const imageParts = images.map((img: any) => ({
      inlineData: {
        data: img.data.split(',')[1] || img.data,
        mimeType: img.mimeType || 'image/png'
      }
    }));

    // If we have history, use it. Otherwise, construct a new chat session with the existing HTML
    const chatConfig = {
      model: "gemini-3-flash-preview",
      config: {
        systemInstruction: SYSTEM_INSTRUCTION,
        temperature: 0.7,
      },
      history: existingProject?.history || []
    };
    
    const chat = ai.chats.create(chatConfig);

    let messagePayload: any[] = [];
    if (!existingProject || !existingProject.history || existingProject.history.length === 0) {
      // No history, feed the current HTML as context before the prompt
      messagePayload.push({ text: `Here is the current HTML code of the website:\n\n\`\`\`html\n${existingHtml}\n\`\`\`\n\nPlease modify this website based on the following request:\n${prompt}` });
    } else {
      messagePayload.push({ text: prompt });
    }
    
    messagePayload.push(...imageParts);

    const response = await chat.sendMessage({ message: messagePayload });

    const rawHtml = response.text || "";
    const cleanedHtml = rawHtml.replace(/```html\n?|```/g, '').trim();

    if (!cleanedHtml) {
      throw new Error("Failed to generate modified HTML content");
    }

    const newHistory = await chat.getHistory();

    // 4. Push Updated Code to GitHub
    const contentEncoded = Buffer.from(cleanedHtml).toString('base64');
    
    const pushResponse = await axios.put(
      `https://api.github.com/repos/${owner}/${repoName}/contents/${targetPath}`,
      {
        message: `Modify site via AuraBuild AI: ${prompt.substring(0, 50)}...`,
        content: contentEncoded,
        sha: sha
      },
      {
        headers: { Authorization: `token ${githubToken}` }
      }
    );

    // 5. Update History (projects.json)
    const folderName = targetPath.split('/')[0];
    
    const updatedProject = {
      id: existingProject?.id || uuidv4(),
      name: existingProject?.name || folderName,
      timestamp: Date.now(),
      prompt: existingProject ? `${existingProject.prompt} -> ${prompt}` : prompt,
      images: [...(existingProject?.images || []), ...images],
      html: cleanedHtml,
      history: newHistory || []
    };
    
    // Remove the old one if it existed, and put the updated one at the front
    if (existingProject) {
      projects = projects.filter((p: any) => p.id !== existingProject.id);
    }
    projects.unshift(updatedProject);
    saveProjects(projects);

    // Sync History to GitHub
    try {
      const historyPath = '.aurabuild/history.json';
      let historySha: string | undefined;
      try {
        const getHistoryFile = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/${historyPath}`, {
          headers: { Authorization: `token ${githubToken}` }
        });
        historySha = getHistoryFile.data.sha;
      } catch (e: any) {
        if (e.response?.status !== 404) console.error("Error checking history file:", e.message);
      }

      const historyEncoded = Buffer.from(JSON.stringify(projects, null, 2)).toString('base64');
      await axios.put(
        `https://api.github.com/repos/${owner}/${repoName}/contents/${historyPath}`,
        {
          message: "Update AuraBuild history from API (Modification)",
          content: historyEncoded,
          ...(historySha && { sha: historySha })
        },
        {
          headers: { Authorization: `token ${githubToken}` }
        }
      );
    } catch (e: any) {
      console.error("Failed to sync history to GitHub during modify-and-deploy:", e.message);
    }

    // 6. Return Success URL
    const pagesUrl = `https://${owner}.github.io/${repoName}/${folderName}/`;

    res.json({
      success: true,
      message: "Website modified and deployed successfully",
      url: pagesUrl,
      githubUrl: pushResponse.data.content.html_url,
      projectId: updatedProject.id
    });

  } catch (error: any) {
    console.error("Modify and Deploy error:", error.response?.data || error.message);
    res.status(500).json({ 
      error: "Failed to modify and deploy", 
      details: error.response?.data?.message || error.message 
    });
  }
});

app.get("/api/github/history", async (req, res) => {
  const token = getGithubToken(req);
  const { repo } = req.query;
  if (!token) return res.status(401).json({ error: "Not connected to GitHub" });
  if (!repo) return res.status(400).json({ error: "Repository is required" });

  try {
    const [owner, repoName] = (repo as string).split('/');
    const response = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/.aurabuild/history.json`, {
      headers: { Authorization: `token ${token}` }
    });
    
    const content = Buffer.from(response.data.content, 'base64').toString('utf8');
    res.json(JSON.parse(content));
  } catch (error: any) {
    if (error.response?.status === 404) {
      res.json([]); // File doesn't exist yet
    } else {
      res.status(500).json({ error: "Failed to fetch history from GitHub" });
    }
  }
});

app.post("/api/github/history", async (req, res) => {
  const token = getGithubToken(req);
  const { repo, projects } = req.body;
  if (!token) return res.status(401).json({ error: "Not connected to GitHub" });
  if (!repo) return res.status(400).json({ error: "Repository is required" });

  try {
    const [owner, repoName] = repo.split('/');
    const path = '.aurabuild/history.json';
    
    // Get SHA if file exists
    let sha: string | undefined;
    try {
      const getFile = await axios.get(`https://api.github.com/repos/${owner}/${repoName}/contents/${path}`, {
        headers: { Authorization: `token ${token}` }
      });
      sha = getFile.data.sha;
    } catch (e: any) {
      if (e.response?.status !== 404) throw e;
    }

    const contentEncoded = Buffer.from(JSON.stringify(projects, null, 2)).toString('base64');
    
    await axios.put(
      `https://api.github.com/repos/${owner}/${repoName}/contents/${path}`,
      {
        message: "Update AuraBuild history",
        content: contentEncoded,
        ...(sha && { sha })
      },
      {
        headers: { Authorization: `token ${token}` }
      }
    );

    res.json({ success: true });
  } catch (error: any) {
    console.error("Failed to save history to GitHub:", error.response?.data || error.message);
    res.status(500).json({ error: "Failed to save history to GitHub" });
  }
});

app.post("/api/github/push", async (req, res) => {
  const token = getGithubToken(req);
  const { owner, repo, path: filePath, content, message } = req.body;

  if (!token) return res.status(401).json({ error: "Not connected to GitHub" });

  try {
    // 1. Check if file exists to get SHA (required for updates)
    let sha: string | undefined;
    try {
      const getFile = await axios.get(`https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`, {
        headers: { Authorization: `token ${token}` }
      });
      sha = getFile.data.sha;
    } catch (e) {
      // File doesn't exist, which is fine for first push
    }

    // 2. Create or update file
    const pushResponse = await axios.put(`https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`, {
      message: message || "Update website from AuraBuild AI",
      content: Buffer.from(content).toString("base64"),
      sha
    }, {
      headers: { Authorization: `token ${token}` }
    });

    res.json({ success: true, url: pushResponse.data.content.html_url });
  } catch (error: any) {
    console.error("GitHub Push error:", error.response?.data || error.message);
    res.status(500).json({ error: error.response?.data?.message || "Failed to push to GitHub" });
  }
});

// Vite middleware for development
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
      define: {
        "process.env.GEMINI_API_KEY": JSON.stringify(process.env.GEMINI_API_KEY),
        "process.env.APP_URL": JSON.stringify(process.env.APP_URL),
      }
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(process.cwd(), "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(process.cwd(), "dist", "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
