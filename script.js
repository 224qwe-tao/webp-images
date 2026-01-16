document.addEventListener('DOMContentLoaded', () => {
    // --- UI 元素 ---
    const dropZone = document.getElementById('drop-zone');
    const folderInput = document.getElementById('folderInput');
    const convertBtn = document.getElementById('convertBtn');
    const stopBtn = document.getElementById('stopBtn');
    const clearBtn = document.getElementById('clearBtn');
    const statusDiv = document.getElementById('status');
    const progressBar = document.getElementById('progressBar');
    const logArea = document.getElementById('log-area');
    const fileStats = document.getElementById('file-stats');

    // --- 狀態變量 ---
    let filesQueue = []; // 待處理文件列表
    let isProcessing = false;
    let stopRequested = false;
    let processedCount = 0;
    let totalCount = 0;
    let outputDirHandle = null; 
    
    // --- 關鍵設定：並發控制 ---
    // 每次同時處理的圖片數量。設為 5 是安全值，避免內存爆滿。
    const BATCH_SIZE = 5; 

    // --- 1. 文件讀取 (支持文件與資料夾) ---
    
    // 遞歸掃描資料夾
    async function scanFiles(items) {
        let files = [];
        
        // 處理 Input 選擇 (FileList)
        if (items instanceof FileList) {
            for (let i = 0; i < items.length; i++) {
                if (items[i].name.toLowerCase().endsWith('.webp')) {
                    const path = items[i].webkitRelativePath || items[i].name;
                    files.push({ file: items[i], path: path });
                }
            }
        } 
        // 處理拖放 (DataTransferItems)
        else {
            const queue = [];
            for (let i = 0; i < items.length; i++) {
                queue.push(items[i].webkitGetAsEntry());
            }
            
            while (queue.length > 0) {
                const entry = queue.shift();
                if (entry.isFile) {
                    if (entry.name.toLowerCase().endsWith('.webp')) {
                        const file = await new Promise(resolve => entry.file(resolve));
                        files.push({ file: file, path: entry.fullPath.substring(1) });
                    }
                } else if (entry.isDirectory) {
                    const reader = entry.createReader();
                    const readEntries = async () => {
                        const batch = await new Promise((resolve, reject) => 
                            reader.readEntries(resolve, reject)
                        );
                        if (batch.length > 0) {
                            queue.push(...batch);
                            await readEntries();
                        }
                    };
                    await readEntries();
                }
            }
        }
        return files;
    }

    // 拖放視覺效果
    dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('highlight'); });
    dropZone.addEventListener('dragleave', () => dropZone.classList.remove('highlight'));
    
    dropZone.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropZone.classList.remove('highlight');
        statusDiv.textContent = "正在掃描文件... (數量多時請稍候)";
        const items = e.dataTransfer.items;
        filesQueue = await scanFiles(items);
        updateStats();
    });

    folderInput.addEventListener('change', async (e) => {
        statusDiv.textContent = "正在掃描文件...";
        filesQueue = await scanFiles(e.target.files);
        updateStats();
    });

    function updateStats() {
        totalCount = filesQueue.length;
        fileStats.textContent = `已加載 ${totalCount} 個 WEBP 文件。`;
        if (totalCount > 0) convertBtn.disabled = false;
        log(`系統就緒。檢測到 ${totalCount} 個文件。`);
        statusDiv.textContent = "準備就緒。";
    }

    // --- 2. 核心轉換引擎 (防崩潰版) ---

    convertBtn.addEventListener('click', async () => {
        const outputMode = document.querySelector('input[name="outputMode"]:checked').value;

        // 檢查：如果是 ZIP 模式且文件超過 300，發出警告
        if (outputMode === 'zip' && totalCount > 300) {
            const confirmZip = confirm("警告：超過 300 張圖片打包成 ZIP 可能會導致瀏覽器崩潰。\n\n強烈建議選擇「直接保存到文件夾」模式。\n\n是否仍要繼續使用 ZIP？");
            if (!confirmZip) return;
        }

        if (outputMode === 'folder') {
            try {
                outputDirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
            } catch (err) {
                alert("必須選擇輸出文件夾才能開始。");
                return;
            }
        }

        startProcessing(outputMode);
    });

    stopBtn.addEventListener('click', () => {
        stopRequested = true;
        statusDiv.textContent = "正在停止...";
        log("用戶請求停止。");
    });

    clearBtn.addEventListener('click', () => {
        location.reload(); // 刷新頁面是清空內存最乾淨的方式
    });

    async function startProcessing(mode) {
        isProcessing = true;
        stopRequested = false;
        processedCount = 0;
        
        convertBtn.disabled = true;
        stopBtn.disabled = false;
        dropZone.style.pointerEvents = 'none';

        let zip = (mode === 'zip') ? new JSZip() : null;

        // --- 批次處理循環 (核心修復) ---
        // 我們不使用 Promise.all 處理所有文件，而是每次只處理 BATCH_SIZE (5個)
        
        for (let i = 0; i < filesQueue.length; i += BATCH_SIZE) {
            if (stopRequested) break;

            // 1. 取出當前批次的 5 個文件
            const batch = filesQueue.slice(i, i + BATCH_SIZE);
            
            // 2. 並行處理這 5 個文件 (這是安全的並行數量)
            const promises = batch.map(async (item) => {
                try {
                    // A. 轉換
                    const pngBlob = await convertWebpToPng(item.file);
                    const pngPath = item.path.replace(/\.webp$/i, '.png');

                    // B. 保存
                    if (mode === 'folder') {
                        await saveFileToFolderStructure(outputDirHandle, pngPath, pngBlob);
                    } else {
                        zip.file(pngPath, pngBlob);
                    }
                    
                    // C. 更新計數
                    processedCount++;
                    updateProgress(item.path);
                    
                    return true; // 成功標記
                } catch (err) {
                    log(`錯誤 (${item.path}): ${err.message}`);
                    return false; // 失敗標記
                }
            });

            // 3. 等待這一批次完全結束
            await Promise.all(promises);

            // 4. 強制暫停 50毫秒，讓瀏覽器有時間進行垃圾回收 (GC) 和更新 UI
            // 這一步是防止頁面卡死/崩潰的關鍵
            await new Promise(r => setTimeout(r, 50));
        }

        // --- 結束處理 ---

        if (mode === 'zip' && !stopRequested && processedCount > 0) {
            statusDiv.textContent = "正在生成 ZIP 文件... 請稍候";
            try {
                const content = await zip.generateAsync({ type: "blob" });
                saveAs(content, "converted_images.zip");
            } catch (err) {
                log("ZIP 生成失敗 (可能內存不足): " + err.message);
                alert("ZIP 生成失敗。請嘗試分批轉換，或使用「直接保存到文件夾」模式。");
            }
        }

        statusDiv.textContent = stopRequested ? "已停止。" : "所有轉換完成！";
        stopBtn.disabled = true;
        convertBtn.disabled = false;
        dropZone.style.pointerEvents = 'auto';
    }

    // --- 輔助功能 ---

    function convertWebpToPng(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            
            reader.onload = (e) => {
                const img = new Image();
                img.src = e.target.result;
                
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0);
                    
                    canvas.toBlob((blob) => {
                        // 清理內存：非常重要！
                        img.src = ""; 
                        canvas.width = 0; 
                        canvas.height = 0;
                        
                        if (blob) resolve(blob);
                        else reject(new Error("Canvas 轉換失敗"));
                    }, 'image/png');
                };
                
                img.onerror = () => reject(new Error("圖片加載失敗 (損壞的文件?)"));
            };
            
            reader.onerror = () => reject(new Error("文件讀取失敗"));
        });
    }

    // 遞歸創建文件夾並保存
    async function saveFileToFolderStructure(rootHandle, path, blob) {
        const parts = path.split('/');
        const fileName = parts.pop(); 
        
        let currentHandle = rootHandle;
        
        // 逐層進入/創建文件夾
        for (const part of parts) {
            currentHandle = await currentHandle.getDirectoryHandle(part, { create: true });
        }
        
        // 寫入文件
        const fileHandle = await currentHandle.getFileHandle(fileName, { create: true });
        const writable = await fileHandle.createWritable();
        await writable.write(blob);
        await writable.close();
    }

    function updateProgress(filename) {
        const percent = (processedCount / totalCount) * 100;
        progressBar.style.width = `${percent}%`;
        statusDiv.textContent = `處理進度: ${processedCount} / ${totalCount}`;
        log(`已保存: ${filename}`);
        logArea.scrollTop = logArea.scrollHeight;
    }

    function log(msg) {
        const div = document.createElement('div');
        div.textContent = `> ${msg}`;
        logArea.appendChild(div);
    }
});