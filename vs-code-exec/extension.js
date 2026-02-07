const vscode = require('vscode');
const WebSocket = require('ws');
const url = require('url');
const fs = require('fs');
const path = require('path');

let wss;
let clients = new Map();
let selectionStates = {};
let currentWebviewView = null;

function activate(context) {
    wss = new WebSocket.Server({ port: 33882 });

    // โฟลเดอร์เก็บสคริปต์
    const scriptsDir = path.join(context.globalStorageUri.fsPath, 'my_scripts');
    if (!fs.existsSync(scriptsDir)) fs.mkdirSync(scriptsDir, { recursive: true });

    const provider = {
        resolveWebviewView: (webviewView) => {
            currentWebviewView = webviewView;
            webviewView.webview.options = { enableScripts: true };
            
            webviewView.webview.onDidReceiveMessage(async message => {
                switch (message.command) {
                    case 'ready': updateWebviewList(); break;
                    case 'toggleAccount': selectionStates[message.name] = message.selected; break;
                    
                    case 'openFile': // ดับเบิลคลิกเพื่อเปิดแก้ไข
                        const openPath = path.join(scriptsDir, message.name);
                        if (fs.existsSync(openPath)) {
                            const doc = await vscode.workspace.openTextDocument(openPath);
                            await vscode.window.showTextDocument(doc);
                        }
                        break;

                    case 'runFile': // คลิกขวารัน
                        const runPath = path.join(scriptsDir, message.name);
                        if (fs.existsSync(runPath)) {
                            const content = fs.readFileSync(runPath, 'utf8');
                            sendToSelected(content);
                        }
                        break;

                    case 'deleteFile': // คลิกขวาลบ
                        const delPath = path.join(scriptsDir, message.name);
                        const confirm = await vscode.window.showWarningMessage(`Delete ${message.name}?`, 'Yes', 'No');
                        if (confirm === 'Yes') {
                            fs.unlinkSync(delPath);
                            updateWebviewList();
                        }
                        break;
                    
                    case 'renameFile': // คลิกขวาแก้ไขชื่อ
                        const oldPath = path.join(scriptsDir, message.name);
                        const newFileName = await vscode.window.showInputBox({ 
                            prompt: 'New file name', 
                            value: message.name 
                        });
                        if (newFileName && newFileName !== message.name) {
                            const newPath = path.join(scriptsDir, newFileName);
                            fs.renameSync(oldPath, newPath);
                            updateWebviewList();
                        }
                        break;
                        
                    case 'createScript':
                        const newName = await vscode.window.showInputBox({ prompt: 'Script Name' });
                        if (newName) {
                            fs.writeFileSync(path.join(scriptsDir, newName), '-- New Script');
                            updateWebviewList();
                        }
                        break;
                }
            });

            webviewView.webview.html = getHtmlContent();
        }
    };

    context.subscriptions.push(vscode.window.registerWebviewViewProvider('my-executor-panel', provider));

    // ฟังการเชื่อมต่อ
    wss.on('connection', (ws, req) => {
        const name = url.parse(req.url, true).query.name || `User-${Math.floor(Math.random() * 1000)}`;
        clients.set(name, ws);
        if (selectionStates[name] === undefined) selectionStates[name] = true;
        updateWebviewList();
        ws.on('close', () => { clients.delete(name); updateWebviewList(); });
    });

    // ส่งโค้ดจาก Editor ปกติ
    context.subscriptions.push(vscode.commands.registerCommand('my-executor.run', () => {
        const editor = vscode.window.activeTextEditor;
        if (editor) sendToSelected(editor.document.getText());
    }));

    // Select All
    context.subscriptions.push(vscode.commands.registerCommand('my-executor.selectAll', () => {
        const allNames = Array.from(clients.keys());
        const isAll = allNames.every(n => selectionStates[n]);
        allNames.forEach(n => selectionStates[n] = !isAll);
        updateWebviewList();
    }));

    function sendToSelected(code) {
        let count = 0;
        clients.forEach((ws, name) => {
            if (selectionStates[name] && ws.readyState === WebSocket.OPEN) {
                ws.send(code);
                count++;
            }
        });
        vscode.window.setStatusBarMessage(`Executed on ${count} accounts`, 2000);
    }

    function updateWebviewList() {
        if (!currentWebviewView) return;
        const scripts = fs.readdirSync(scriptsDir).filter(f => !fs.statSync(path.join(scriptsDir, f)).isDirectory());
        currentWebviewView.webview.postMessage({
            command: 'update',
            accounts: Array.from(clients.keys()),
            states: selectionStates,
            scripts: scripts
        });
    }
}

function getHtmlContent() {
    return `
    <html>
    <head>
        <style>
            body { padding: 10px; color: var(--vscode-foreground); font-family: var(--vscode-font-family); user-select: none; }
            .section-title { font-weight: bold; margin: 15px 0 5px 0; opacity: 0.6; display: flex; justify-content: space-between; }
            .item { display: flex; align-items: center; padding: 4px; border-radius: 4px; cursor: pointer; }
            .item:hover { background: var(--vscode-list-hoverBackground); }
            
            /* Custom Context Menu */
            #context-menu {
                position: fixed; display: none; background: var(--vscode-menu-background);
                color: var(--vscode-menu-foreground); border: 1px solid var(--vscode-menu-border);
                box-shadow: 0 2px 5px rgba(0,0,0,0.5); z-index: 1000; padding: 5px 0;
            }
            .menu-item { padding: 5px 20px; cursor: pointer; font-size: 12px; }
            .menu-item:hover { background: var(--vscode-menu-selectionBackground); color: var(--vscode-menu-selectionForeground); }

            input { margin-right: 8px; }
            #script-list .item { padding-left: 10px; }
        </style>
    </head>
    <body>
        <div class="section-title">
            ACCOUNTS <span id="account-count">(0)</span>
        </div>
        <div id="acc-list"></div>

        <div class="section-title">
            SCRIPTS 
            <button onclick="vscode.postMessage({command:'createScript'})" style="cursor:pointer; background:none; border:none; color:cyan;">+ New</button>
        </div>
        <div id="script-list"></div>

        <div id="context-menu">
            <div class="menu-item" onclick="menuAction('runFile')">Run</div>
            <div class="menu-item" onclick="menuAction('openFile')">Edit</div>
            <div class="menu-item" onclick="menuAction('renameFile')">Rename</div>
            <div style="border-top:1px solid #444; margin:5px 0;"></div>
            <div class="menu-item" style="color:#ff5555;" onclick="menuAction('deleteFile')">Delete</div>
        </div>

        <script>
            const vscode = acquireVsCodeApi();
            let selectedFile = '';

            window.onload = () => vscode.postMessage({ command: 'ready' });

            window.addEventListener('message', event => {
                const { command, accounts, states, scripts } = event.data;
                if (command === 'update') {
                    // Render Accounts
                    document.getElementById('account-count').textContent = \`(\${accounts.length})\`;
                    document.getElementById('acc-list').innerHTML = accounts.map(name => \`
                        <div class="item">
                            <input type="checkbox" \${states[name]?'checked':''} onchange="toggle('\${name}', this.checked)">
                            \${name}
                        </div>\`).join('');

                    // Render Scripts
                    document.getElementById('script-list').innerHTML = scripts.map(file => \`
                        <div class="item script-file" 
                             ondblclick="openScript('\${file}')" 
                             oncontextmenu="showMenu(event, '\${file}')">
                            📄 \${file}
                        </div>\`).join('');
                }
            });

            // ปิดเมนูเมื่อคลิกที่อื่น
            window.addEventListener('click', () => {
                document.getElementById('context-menu').style.display = 'none';
            });

            function showMenu(e, fileName) {
                e.preventDefault();
                selectedFile = fileName;
                const menu = document.getElementById('context-menu');
                menu.style.display = 'block';
                menu.style.left = e.pageX + 'px';
                menu.style.top = e.pageY + 'px';
            }

            function menuAction(command) {
                vscode.postMessage({ command, name: selectedFile });
                document.getElementById('context-menu').style.display = 'none';
            }

            function openScript(name) { vscode.postMessage({ command: 'openFile', name }); }
            function toggle(name, s) { vscode.postMessage({ command: 'toggleAccount', name, selected: s }); }
        </script>
    </body>
    </html>`;
}

module.exports = { activate, deactivate: () => wss && wss.close() };