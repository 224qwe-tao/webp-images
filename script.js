document.addEventListener('DOMContentLoaded', () => {
    const fileInput = document.getElementById('fileInput');
    const convertBtn = document.getElementById('convertBtn');
    const clearBtn = document.getElementById('clearBtn');
    const fileCountDisplay = document.getElementById('file-count');
    const statusDisplay = document.getElementById('status');
    const folderNote = document.getElementById('folder-note');
    const radioButtons = document.getElementsByName('outputMode');

    let processedBlobs = []; // Stores objects { name: "filename.png", blob: data }

    // Toggle note visibility based on selection
    radioButtons.forEach(radio => {
        radio.addEventListener('change', (e) => {
            folderNote.style.display = e.target.value === 'folder' ? 'block' : 'none';
        });
    });

    // 1. Handle File Selection
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            fileCountDisplay.textContent = `${e.target.files.length} file(s)/archive(s) loaded`;
            convertBtn.disabled = false;
        }
    });

    // 2. Clear Functionality
    clearBtn.addEventListener('click', () => {
        fileInput.value = '';
        processedBlobs = [];
        fileCountDisplay.textContent = 'No files selected';
        statusDisplay.textContent = '';
        convertBtn.disabled = true;
    });

    // 3. Main Logic
    convertBtn.addEventListener('click', async () => {
        const files = Array.from(fileInput.files);
        if (files.length === 0) return;

        statusDisplay.textContent = 'Analyzing files...';
        convertBtn.disabled = true;
        clearBtn.disabled = true;
        processedBlobs = []; // Reset

        try {
            // STEP A: Extract and Convert everything to PNG Blobs
            for (let i = 0; i < files.length; i++) {
                const file = files[i];

                if (file.name.toLowerCase().endsWith('.zip')) {
                    statusDisplay.textContent = `Unzipping ${file.name}...`;
                    await processZipFile(file);
                } else if (file.name.toLowerCase().endsWith('.webp')) {
                    statusDisplay.textContent = `Converting ${file.name}...`;
                    const pngBlob = await convertWebpToPng(file);
                    processedBlobs.push({
                        name: file.name.replace(/\.[^/.]+$/, "") + ".png",
                        blob: pngBlob
                    });
                }
            }

            if (processedBlobs.length === 0) {
                throw new Error("No WEBP files found in selection.");
            }

            // STEP B: Handle Output (Zip vs Folder)
            const outputMode = document.querySelector('input[name="outputMode"]:checked').value;

            if (outputMode === 'zip') {
                await downloadAsZip();
            } else {
                await saveToFolder();
            }

        } catch (error) {
            console.error(error);
            statusDisplay.textContent = `Error: ${error.message}`;
            statusDisplay.style.color = "red";
        } finally {
            convertBtn.disabled = false;
            clearBtn.disabled = false;
        }
    });

    // --- Helper Functions ---

    // Extract ZIP and process WebP files inside
    async function processZipFile(zipFile) {
        const zip = new JSZip();
        const content = await zip.loadAsync(zipFile);
        
        const webpFiles = Object.keys(content.files).filter(filename => 
            filename.toLowerCase().endsWith('.webp') && !content.files[filename].dir
        );

        for (const filename of webpFiles) {
            const fileData = await content.files[filename].async("blob");
            const pngBlob = await convertWebpToPng(fileData);
            
            // Handle folder paths inside zip (flatten or keep name)
            const pureName = filename.split('/').pop().replace('.webp', '.png');
            processedBlobs.push({ name: pureName, blob: pngBlob });
        }
    }

    // Convert Single WEBP Blob to PNG Blob
    function convertWebpToPng(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onload = (event) => {
                const img = new Image();
                img.src = event.target.result;
                img.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.width;
                    canvas.height = img.height;
                    canvas.getContext('2d').drawImage(img, 0, 0);
                    canvas.toBlob(b => b ? resolve(b) : reject('Conversion failed'), 'image/png');
                };
                img.onerror = () => reject(new Error('Image load failed'));
            };
            reader.onerror = () => reject(new Error('File read failed'));
        });
    }

    // Option 1: Download as ZIP
    async function downloadAsZip() {
        statusDisplay.textContent = 'Creating Output ZIP...';
        const zip = new JSZip();
        processedBlobs.forEach(item => zip.file(item.name, item.blob));
        
        const content = await zip.generateAsync({ type: "blob" });
        saveAs(content, "converted_images.zip");
        statusDisplay.textContent = 'Success! ZIP Downloaded.';
        statusDisplay.style.color = "green";
    }

    // Option 2: Save to Folder (File System Access API)
    async function saveToFolder() {
        if (!('showDirectoryPicker' in window)) {
            alert("Your browser does not support picking a specific folder. Downloading as ZIP instead.");
            return downloadAsZip();
        }

        try {
            statusDisplay.textContent = 'Please select a folder...';
            const dirHandle = await window.showDirectoryPicker();
            
            statusDisplay.textContent = 'Writing files to folder...';
            for (const item of processedBlobs) {
                // Get a handle for the specific file
                const fileHandle = await dirHandle.getFileHandle(item.name, { create: true });
                // Create a writable stream
                const writable = await fileHandle.createWritable();
                // Write the blob
                await writable.write(item.blob);
                await writable.close();
            }
            statusDisplay.textContent = 'Success! All files saved to your folder.';
            statusDisplay.style.color = "green";
        } catch (err) {
            if (err.name === 'AbortError') {
                statusDisplay.textContent = 'Folder selection cancelled.';
            } else {
                console.error(err);
                statusDisplay.textContent = 'Error writing to folder.';
            }
        }
    }
});