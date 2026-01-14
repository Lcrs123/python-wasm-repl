import { EditorView, basicSetup } from "https://esm.sh/codemirror";
import { python } from "https://esm.sh/@codemirror/lang-python";
import { autocompletion } from "https://esm.sh/@codemirror/autocomplete";
import { oneDark } from "https://esm.sh/@codemirror/theme-one-dark";

// DOM Elements
const statusText = document.getElementById("status-text");
const progressFill = document.getElementById("progress-fill");
const outputElement = document.getElementById("output");
const runButton = document.getElementById("run-btn");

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
 * 2. Editor Initialization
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
                    localStorage.setItem('python-repl-code', editor.state.doc.toString());
                }
            })
        ],
        parent: document.getElementById("editor-container")
    });
}

/**
 * 3. Pyodide Initialization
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
 * 4. Code Execution
 */
async function runCode() {
    if (runButton.disabled) return;
    
    const code = editor.state.doc.toString();
    runButton.disabled = true;
    outputElement.innerText = "Running...\n";
    
    // Setup standard output to the console div
    pyodide.setStdout({ batched: (str) => outputElement.innerText += str + "\n" });

    try {
        // Auto-fetch imports
        await pyodide.loadPackagesFromImports(code, {
            messageCallback: (m) => statusText.innerText = `Loading: ${m}`
        });

        const result = await pyodide.runPythonAsync(code);
        if (result !== undefined) outputElement.innerText += `\n[Result]: ${result}`;
        statusText.innerText = "Success";
    } catch (err) {
        outputElement.innerText += `\n[Error]: ${err}`;
        statusText.innerText = "Runtime Error";
    } finally {
        runButton.disabled = false;
    }
}

// Global Event Listeners
runButton.addEventListener("click", runCode);
window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.key === 'Enter') runCode();
});

// Boot
initRuntime();
