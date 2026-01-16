import { EditorView, basicSetup } from "https://esm.sh/codemirror";
import { python } from "https://esm.sh/@codemirror/lang-python";
import { autocompletion } from "https://esm.sh/@codemirror/autocomplete";
import { oneDark } from "https://esm.sh/@codemirror/theme-one-dark";

// DOM Elements
const statusText = document.getElementById("status-text");
const progressFill = document.getElementById("progress-fill");
const outputElement = document.getElementById("output");
const runButton = document.getElementById("run-btn");
const burgerBtn = document.getElementById("burger-btn");
const sidebar = document.getElementById("sidebar");
const closeSidebar = document.getElementById("close-sidebar");
const overlay = document.getElementById("overlay");
const packagesList = document.getElementById("packages-list");

let pyodide;
let editor;

/**
 * 1. Live Python Autocompletion Source
 */
async function pythonCompletionSource(context) {
    let word = context.matchBefore(/[\w.]*/);
    if (!word || (word.from == word.to && !context.explicit) || !pyodide) return null;

    const lastDotIndex = word.text.lastIndexOf('.');
    let target = lastDotIndex !== -1 ? word.text.substring(0, lastDotIndex) : "";
    let query = lastDotIndex !== -1 ? word.text.substring(lastDotIndex + 1) : word.text;

    try {
        const pyCode = target 
            ? `import json; json.dumps(dir(${target}) if "${target}" in globals() or "${target}" in __builtins__ else [])`
            : `import json; json.dumps(list(globals().keys()) + list(__builtins__.__dict__.keys()))`;
        
        const results = JSON.parse(await pyodide.runPythonAsync(pyCode));
        return {
            from: word.from + lastDotIndex + 1,
            options: results.filter(item => item.startsWith(query) && !item.startsWith('_'))
                            .map(item => ({ label: item, type: "variable" }))
        };
    } catch (e) { return null; }
}

/**
 * 2. Import Detection and Preloading
 */
let preloadTimeout;
let loadedPackages = new Set();

function updatePackagesList() {
    if (loadedPackages.size === 0) {
        packagesList.innerHTML = '<p style="color: #888; font-size: 13px;">No packages loaded yet.</p>';
    } else {
        const sorted = Array.from(loadedPackages).sort();
        packagesList.innerHTML = sorted.map(pkg => `
            <div class="package-item">
                <span class="package-name">${pkg}</span>
                <span class="package-badge">loaded</span>
            </div>
        `).join('');
    }
}

async function detectAndPreloadImports(code) {
    if (!pyodide) return;
    
    try {
        // Extract import statements
        const importMatches = code.match(/^(?:from|import)\s+(\w+)/gm);
        if (!importMatches) return;
        
        const packages = new Set(
            importMatches.map(line => {
                const match = line.match(/^(?:from|import)\s+(\w+)/);
                return match ? match[1] : null;
            }).filter(Boolean)
        );
        
        // Filter out already loaded packages and builtins
        const builtins = ['sys', 'os', 'math', 'json', 're', 'time', 'random', 'collections', 'itertools'];
        const toLoad = [...packages].filter(pkg => !loadedPackages.has(pkg) && !builtins.includes(pkg));
        
        if (toLoad.length === 0) return;
        
        for (const pkg of toLoad) {
            try {
                statusText.innerText = `Preloading: ${pkg}`;
                statusText.style.color = "#cca700";
                await pyodide.loadPackage(pkg);
                loadedPackages.add(pkg);
                updatePackagesList();
            } catch (err) {
                // Package might not exist in Pyodide, silently continue
                console.log(`Package ${pkg} not available in Pyodide`);
            }
        }
        
        statusText.innerText = "Runtime Ready";
        statusText.style.color = "#4ec9b0";
    } catch (err) {
        console.error("Preload error:", err);
    }
}

/**
 * 3. Editor Initialization
 */
function setupEditor() {
    const savedCode = localStorage.getItem('python-repl-code') || "import sys\nprint(f'Python Version: {sys.version}')\n";

    editor = new EditorView({
        doc: savedCode,
        extensions: [
            basicSetup,
            python(),
            oneDark,
            autocompletion({ override: [pythonCompletionSource] }),
            EditorView.updateListener.of((update) => {
                if (update.docChanged) {
                    const code = editor.state.doc.toString();
                    localStorage.setItem('python-repl-code', code);
                    
                    // Debounce preload check
                    clearTimeout(preloadTimeout);
                    preloadTimeout = setTimeout(() => detectAndPreloadImports(code), 1000);
                }
            })
        ],
        parent: document.getElementById("editor-container")
    });
    
    // Preload imports from saved code
    detectAndPreloadImports(savedCode);
}

/**
 * 4. Pyodide Initialization
 */
async function initRuntime() {
    try {
        outputElement.innerText = "Loading Pyodide WASM...";
        progressFill.style.width = "30%";

        pyodide = await loadPyodide({
            indexURL: "https://cdn.jsdelivr.net/pyodide/v0.26.1/full/"
        });

        progressFill.style.width = "60%";
        statusText.innerText = "Installing Micropip...";
        await pyodide.loadPackage("micropip");
        loadedPackages.add("micropip");
        updatePackagesList();

        setupEditor();

        statusText.innerText = "Runtime Ready";
        statusText.style.color = "#4ec9b0";
        progressFill.style.width = "100%";
        runButton.disabled = false;
        outputElement.innerText = ">>> Ready. Press Ctrl+Enter to execute.";
    } catch (err) {
        statusText.innerText = "Critical Error";
        outputElement.innerText = "Failed to boot: " + err.message;
    }
}

/**
 * 5. Code Execution
 */
async function runCode() {
    if (runButton.disabled) return;
    
    const code = editor.state.doc.toString();
    runButton.disabled = true;
    outputElement.innerText = "Running...\n";
    
    // Setup standard output to the console div
    pyodide.setStdout({ batched: (str) => outputElement.innerText += str + "\n" });

    try {
        const result = await pyodide.runPythonAsync(code);
        if (result !== undefined) outputElement.innerText += `\n[Result]: ${result}`;
        statusText.innerText = "Success";
        statusText.style.color = "#4ec9b0";
    } catch (err) {
        outputElement.innerText += `\n[Error]: ${err}`;
        statusText.innerText = "Runtime Error";
        statusText.style.color = "#f48771";
    } finally {
        runButton.disabled = false;
    }
}

// Global Event Listeners
runButton.addEventListener("click", runCode);
window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'Enter') runCode();
});

// Sidebar controls
burgerBtn.addEventListener("click", () => {
    sidebar.classList.add("open");
    overlay.classList.add("visible");
});

closeSidebar.addEventListener("click", () => {
    sidebar.classList.remove("open");
    overlay.classList.remove("visible");
});

overlay.addEventListener("click", () => {
    sidebar.classList.remove("open");
    overlay.classList.remove("visible");
});

// Boot
initRuntime();
