(function () {
    'use strict';

    var optimizedImages = [];
    var runSeq = 0;

    var dropzone     = document.getElementById('io-dropzone');
    var fileInput    = document.getElementById('io-file-input');
    var formatSelect = document.getElementById('io-format');
    var qualitySlider = document.getElementById('io-quality');
    var qualityValue = document.getElementById('io-quality-value');
    var maxWidthInput = document.getElementById('io-max-width');
    var maxHeightInput = document.getElementById('io-max-height');
    var processingEl = document.getElementById('io-processing');
    var errorEl      = document.getElementById('io-error');
    var resultsEl    = document.getElementById('io-results');
    var gridEl       = document.getElementById('io-grid');

    function formatBytes(bytes) {
        if (bytes === 0) return '0 B';
        if (bytes < 1024) return bytes + ' B';
        var kb = bytes / 1024;
        if (kb < 1024) return kb.toFixed(1) + ' KB';
        return (kb / 1024).toFixed(2) + ' MB';
    }

    function pct(original, optimized) {
        if (original === 0) return '0';
        return ((1 - optimized / original) * 100).toFixed(1);
    }

    function getOutputExtension(mimeType) {
        switch (mimeType) {
            case 'image/webp': return '.webp';
            case 'image/jpeg': return '.jpg';
            case 'image/png':  return '.png';
            case 'image/avif': return '.avif';
            default: return '.webp';
        }
    }

    function getFormatLabel(mimeType) {
        switch (mimeType) {
            case 'image/webp': return 'WebP';
            case 'image/jpeg': return 'JPEG';
            case 'image/png':  return 'PNG';
            case 'image/avif': return 'AVIF';
            default: return 'WebP';
        }
    }

    function replaceExtension(filename, newExt) {
        var dot = filename.lastIndexOf('.');
        var base = dot === -1 ? filename : filename.substring(0, dot);
        return base + newExt;
    }

    // Encodes for both element text and quoted attributes.
    function escapeHtml(str) {
        return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function showError(msg) {
        errorEl.textContent = msg;
        errorEl.classList.add('visible');
    }

    function hideError() {
        errorEl.textContent = '';
        errorEl.classList.remove('visible');
    }

    qualitySlider.addEventListener('input', function () {
        qualityValue.textContent = qualitySlider.value + '%';
    });

    // AVIF feature detection: add option if supported
    (function detectAvif() {
        var canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        canvas.toBlob(function (blob) {
            if (blob && blob.type === 'image/avif') {
                var opt = document.createElement('option');
                opt.value = 'image/avif';
                opt.textContent = 'AVIF';
                formatSelect.appendChild(opt);
            }
        }, 'image/avif', 0.5);
    })();

    function getResizeConstraints() {
        var mw = maxWidthInput ? parseInt(maxWidthInput.value, 10) : 0;
        var mh = maxHeightInput ? parseInt(maxHeightInput.value, 10) : 0;
        return { maxWidth: mw > 0 ? mw : 0, maxHeight: mh > 0 ? mh : 0 };
    }

    function computeResizedDimensions(origW, origH, maxW, maxH) {
        var w = origW, h = origH;
        if (maxW > 0 && w > maxW) { h = Math.max(1, Math.round(h * (maxW / w))); w = maxW; }
        if (maxH > 0 && h > maxH) { w = Math.max(1, Math.round(w * (maxH / h))); h = maxH; }
        return { width: w, height: h };
    }

    function processImage(file, outputFormat, quality, resize) {
        return new Promise(function (resolve) {
            var reader = new FileReader();
            reader.onload = function (e) {
                var img = new Image();
                img.onload = function () {
                    var dims = computeResizedDimensions(img.naturalWidth, img.naturalHeight, resize.maxWidth, resize.maxHeight);

                    var canvas = document.createElement('canvas');
                    canvas.width = dims.width;
                    canvas.height = dims.height;
                    var ctx = canvas.getContext('2d');
                    // JPEG has no alpha: without an opaque fill every transparent pixel encodes as black.
                    if (outputFormat === 'image/jpeg') {
                        ctx.fillStyle = '#ffffff';
                        ctx.fillRect(0, 0, dims.width, dims.height);
                    }
                    ctx.drawImage(img, 0, 0, dims.width, dims.height);

                    var qualityParam = quality / 100;
                    canvas.toBlob(function (blob) {
                        if (!blob) {
                            resolve({ success: false, name: file.name, error: 'Conversion failed -- format may not be supported by this browser.' });
                            return;
                        }
                        var previewUrl = URL.createObjectURL(blob);
                        resolve({
                            success: true, name: file.name,
                            outputName: replaceExtension(file.name, getOutputExtension(outputFormat)),
                            originalSize: file.size, optimizedSize: blob.size,
                            width: dims.width, height: dims.height,
                            originalWidth: img.naturalWidth, originalHeight: img.naturalHeight,
                            blob: blob, previewUrl: previewUrl, format: outputFormat
                        });
                    }, outputFormat, qualityParam);
                };
                img.onerror = function () { resolve({ success: false, name: file.name, error: 'Could not load image.' }); };
                img.src = e.target.result;
            };
            reader.onerror = function () { resolve({ success: false, name: file.name, error: 'Could not read file.' }); };
            reader.readAsDataURL(file);
        });
    }

    function assignOutputNames(images) {
        var successful = images.filter(function (img) { return img.success; });
        var taken = new Set(successful.map(function (img) { return img.outputName; }));
        var nextSuffix = new Map();
        successful.forEach(function (img) {
            var original = img.outputName;
            var suffix = nextSuffix.get(original);
            if (suffix === undefined) {
                nextSuffix.set(original, 2);
                return;
            }
            var dot = original.lastIndexOf('.');
            var base = dot === -1 ? original : original.substring(0, dot);
            var ext = dot === -1 ? '' : original.substring(dot);
            var name;
            do {
                name = base + ' (' + suffix + ')' + ext;
                suffix++;
            } while (taken.has(name));
            nextSuffix.set(original, suffix);
            taken.add(name);
            img.outputName = name;
        });
    }

    async function processFiles(fileList) {
        var imageFiles = [];
        for (var i = 0; i < fileList.length; i++) {
            if (fileList[i].type.startsWith('image/')) imageFiles.push(fileList[i]);
        }

        if (imageFiles.length === 0) {
            showError('No valid image files found. Please select PNG, JPG, GIF, BMP, SVG, or WebP files.');
            return;
        }

        // Each run has a number and builds its results privately. A drop made while an earlier batch is still
        // encoding supersedes it: the earlier run stops at its next await, throws away its own previews and never
        // touches the grid or the spinner, so two batches can no longer interleave.
        var run = ++runSeq;
        hideError();
        processingEl.classList.add('visible');
        resultsEl.classList.remove('visible');

        // Settings are read once, when the run starts.
        var outputFormat = formatSelect.value;
        var quality = parseInt(qualitySlider.value, 10);
        var resize = getResizeConstraints();
        var runResults = [];

        for (var j = 0; j < imageFiles.length; j++) {
            var result = await processImage(imageFiles[j], outputFormat, quality, resize);
            if (run !== runSeq) {
                runResults.concat([result]).forEach(revokePreview);
                return;
            }
            runResults.push(result);
        }

        assignOutputNames(runResults);
        optimizedImages.forEach(revokePreview);
        optimizedImages = runResults;
        processingEl.classList.remove('visible');
        renderResults();
    }

    function revokePreview(img) { if (img && img.previewUrl) URL.revokeObjectURL(img.previewUrl); }

    function renderResults() {
        if (optimizedImages.length === 0) { resultsEl.classList.remove('visible'); return; }

        resultsEl.classList.add('visible');
        gridEl.innerHTML = '';

        var totalOriginal = 0, totalOptimized = 0, successCount = 0;

        optimizedImages.forEach(function (img, idx) {
            var card = document.createElement('div');
            card.className = 'io-card';

            // The markup below is static; every file-derived value (a file name
            // can hold quotes and markup) is set afterwards as text or a property.
            if (!img.success) {
                card.innerHTML =
                    '<div class="io-card-preview" style="background: rgba(239, 68, 68, 0.1); color: #fca5a5; font-size: 0.85rem; padding: 1rem;">' +
                        '<div style="text-align: center;"><i class="fas fa-exclamation-triangle" style="font-size: 1.5rem; margin-bottom: 0.5rem; display: block;"></i><span class="io-card-error"></span></div>' +
                    '</div>' +
                    '<div class="io-card-body">' +
                        '<div class="io-card-name"></div>' +
                    '</div>';
                card.querySelector('.io-card-error').textContent = String(img.error);
                var failedName = card.querySelector('.io-card-name');
                failedName.textContent = img.name;
                failedName.title = img.name;
                gridEl.appendChild(card);
                return;
            }

            totalOriginal += img.originalSize;
            totalOptimized += img.optimizedSize;
            successCount++;

            var saved = pct(img.originalSize, img.optimizedSize);
            var isLarger = img.optimizedSize > img.originalSize;
            var savingsClass = isLarger ? 'io-card-savings negative' : 'io-card-savings';
            var savingsText = isLarger ? '+' + Math.abs(parseFloat(saved)).toFixed(1) + '%' : '-' + saved + '%';
            var resized = (img.originalWidth && img.originalWidth !== img.width) || (img.originalHeight && img.originalHeight !== img.height);
            var dimsHtml = img.width + ' x ' + img.height + 'px';
            if (resized) dimsHtml += ' <span style="opacity:.6">(from ' + img.originalWidth + ' x ' + img.originalHeight + ')</span>';

            card.innerHTML =
                '<div class="io-card-preview">' +
                    '<img>' +
                    '<span class="io-card-format-badge">' + getFormatLabel(img.format) + '</span>' +
                '</div>' +
                '<div class="io-card-body">' +
                    '<div class="io-card-name"></div>' +
                    '<div class="io-card-dimensions">' + dimsHtml + '</div>' +
                    '<div class="io-card-stats">' +
                        '<div class="io-card-sizes">' +
                            '<span class="io-card-original">' + formatBytes(img.originalSize) + '</span>' +
                            '<span class="io-card-arrow"><i class="fas fa-arrow-right"></i></span>' +
                            '<span class="io-card-optimized">' + formatBytes(img.optimizedSize) + '</span>' +
                        '</div>' +
                        '<span class="' + savingsClass + '">' + savingsText + '</span>' +
                    '</div>' +
                    '<div class="io-card-actions">' +
                        '<button class="io-btn" data-action="io-download" data-idx="' + idx + '">' +
                            '<i class="fas fa-download"></i> Download' +
                        '</button>' +
                    '</div>' +
                '</div>';

            var previewImg = card.querySelector('.io-card-preview img');
            previewImg.src = img.previewUrl;
            previewImg.alt = img.outputName;
            var cardName = card.querySelector('.io-card-name');
            cardName.textContent = img.outputName;
            cardName.title = img.outputName;

            gridEl.appendChild(card);
        });

        document.getElementById('io-stat-files').textContent = successCount;
        document.getElementById('io-stat-original').textContent = formatBytes(totalOriginal);
        document.getElementById('io-stat-optimized').textContent = formatBytes(totalOptimized);
        document.getElementById('io-stat-saved').textContent = totalOriginal > 0 ? pct(totalOriginal, totalOptimized) + '%' : '0%';
        document.getElementById('io-download-all').style.display = successCount > 1 ? 'inline-flex' : 'none';
    }

    function ioDownloadSingle(idx) {
        var img = optimizedImages[idx];
        if (!img || !img.success) return;
        var url = URL.createObjectURL(img.blob);
        var a = document.createElement('a');
        a.href = url; a.download = img.outputName;
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
    }

    document.addEventListener('click', function (e) {
        var target = e.target.closest('[data-action="io-download"]');
        if (target) ioDownloadSingle(parseInt(target.getAttribute('data-idx'), 10));
    });

    window.ioDownloadAll = async function () {
        if (typeof JSZip === 'undefined') { showError('JSZip library not loaded. Please refresh the page.'); return; }
        var zip = new JSZip();
        optimizedImages.forEach(function (img) {
            if (img.success) zip.file(img.outputName, img.blob);
        });
        var blob = await zip.generateAsync({ type: 'blob' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'optimized-images.zip';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        URL.revokeObjectURL(url);
    };

    window.ioClearResults = function () {
        runSeq++;                                  // a batch still encoding is discarded, not drawn
        processingEl.classList.remove('visible');
        optimizedImages.forEach(revokePreview);
        optimizedImages = [];
        gridEl.innerHTML = '';
        resultsEl.classList.remove('visible');
        hideError();
    };

    fileInput.addEventListener('change', function (e) {
        if (e.target.files.length > 0) processFiles(e.target.files);
        e.target.value = '';
    });

    dropzone.addEventListener('dragover', function (e) { e.preventDefault(); dropzone.classList.add('dragover'); });
    dropzone.addEventListener('dragleave', function () { dropzone.classList.remove('dragover'); });
    dropzone.addEventListener('drop', function (e) {
        e.preventDefault(); dropzone.classList.remove('dragover');
        if (e.dataTransfer.files.length > 0) processFiles(e.dataTransfer.files);
    });
})();
