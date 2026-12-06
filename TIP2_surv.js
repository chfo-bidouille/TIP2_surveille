// ==UserScript==
// @name         TIP2 surveillance
// @namespace    http://tampermonkey.net/
// @version      1.0.0
// @description  Surveille les modifications dans TIP2
// @author       Chfo
// @match        https://tip2.sbb.ch/*
// @icon         data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==
// @grant        none
// ==/UserScript==

(function() {
    'use strict';

    // ═══════════════════════════════════════════
    // Diff algorithme (Myers – O(ND))
    // ═══════════════════════════════════════════
    function myersDiff(a, b) {
        const N = a.length, M = b.length;
        const max = N + M;
        if (max === 0) return [];

        const V = new Array(2 * max + 1);
        const trace = [];
        const offset = max;

        V[offset + 1] = 0;

        for (let d = 0; d <= max; d++) {
            for (let k = -d; k <= d; k += 2) {
                let x;
                if (k === -d || (k !== d && V[offset + k - 1] < V[offset + k + 1])) {
                    x = V[offset + k + 1];
                } else {
                    x = V[offset + k - 1] + 1;
                }
                let y = x - k;

                while (x < N && y < M && a[x] === b[y]) {
                    x++;
                    y++;
                }

                V[offset + k] = x;

                if (x >= N && y >= M) {
                    // Backtrack pour reconstruire le chemin
                    const path = [];
                    let cx = x, cy = y;
                    for (let d2 = d; d2 > 0; d2--) {
                        for (let k2 = -d2; k2 <= d2; k2 += 2) {
                            const prevK = k2 === -d2 || (k2 !== d2 && V[offset + k2 - 1] < V[offset + k2 + 1])
                                ? k2 + 1 : k2 - 1;
                            const prevX = V[offset + prevK];
                            const prevY = prevX - prevK;
                            if (k2 === k) {
                                // diagonale (match)
                                while (cx > prevX && cy > prevY) {
                                    path.push({ type: 'same', idx: cx - 1 });
                                    cx--; cy--;
                                }
                                // insertion ou suppression
                                if (cx === prevX) {
                                    path.push({ type: 'add', idx: cy - 1 });
                                    cy--;
                                } else {
                                    path.push({ type: 'del', idx: cx - 1 });
                                    cx--;
                                }
                            }
                        }
                        // On ne peut pas backtracker facilement sans stocker les V
                        break;
                    }
                    // Simplification : on retourne juste les indices modifiés
                    return buildOpsFromDiff(a, b, d);
                }
            }
        }
        return buildOpsFromDiff(a, b, max);
    }

    // Version simplifiée et robuste : on utilise un LCS par programmation dynamique
    // pour des pages de taille raisonnable (< 10 000 mots)
    function computeDiff(a, b) {
        const N = a.length, M = b.length;

        // Si trop long, on bascule en mode "ligne"
        if (N * M > 10_000_000) {
            return fallbackDiff(a, b);
        }

        // DP table (N+1) x (M+1)
        const dp = Array.from({ length: N + 1 }, () => new Uint32Array(M + 1));

        for (let i = N - 1; i >= 0; i--) {
            for (let j = M - 1; j >= 0; j--) {
                if (a[i] === b[j]) {
                    dp[i][j] = dp[i + 1][j + 1] + 1;
                } else {
                    dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
                }
            }
        }

        // Backtrack
        const ops = [];
        let i = 0, j = 0;
        while (i < N && j < M) {
            if (a[i] === b[j]) {
                ops.push({ type: 'same', aIdx: i, bIdx: j });
                i++; j++;
            } else if (dp[i + 1][j] >= dp[i][j + 1]) {
                ops.push({ type: 'del', aIdx: i });
                i++;
            } else {
                ops.push({ type: 'add', bIdx: j });
                j++;
            }
        }
        while (i < N) { ops.push({ type: 'del', aIdx: i }); i++; }
        while (j < M) { ops.push({ type: 'add', bIdx: j }); j++; }

        return ops;
    }

    function fallbackDiff(a, b) {
        // Mode dégradé : comparaison positionnelle simple
        const ops = [];
        const len = Math.max(a.length, b.length);
        for (let i = 0; i < len; i++) {
            if (i < a.length && i < b.length && a[i] === b[i]) {
                ops.push({ type: 'same', aIdx: i, bIdx: i });
            } else if (i < a.length && i < b.length) {
                ops.push({ type: 'del', aIdx: i });
                ops.push({ type: 'add', bIdx: i });
            } else if (i < a.length) {
                ops.push({ type: 'del', aIdx: i });
            } else {
                ops.push({ type: 'add', bIdx: i });
            }
        }
        return ops;
    }

    // ═══════════════════════════════════════════
    // Capture & Highlight
    // ═══════════════════════════════════════════
    const STORAGE_KEY = 'pageDiffSnapshot_v2';

    /**
     * Capture tous les mots de la page avec leur position dans le DOM.
     * Retourne : { words: string[], nodeMap: [{nodeIdx, wordStart, wordEnd}] }
     */
    function captureWords() {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const words = [];
        const nodeMap = [];
        let node;
        let nodeIdx = 0;

        while ((node = walker.nextNode())) {
            const text = node.textContent;
            if (!text.trim()) continue;

            const tokens = text.split(/(\s+)/); // mots + espaces
            let wordStart = words.length;

            for (const token of tokens) {
                if (token.trim()) {
                    words.push(token.trim());
                }
            }

            const wordEnd = words.length;
            if (wordEnd > wordStart) {
                nodeMap.push({ nodeIdx, wordStart, wordEnd });
            }
            nodeIdx++;
        }

        return { words, nodeMap };
    }

    function saveSnapshot() {
        const { words } = captureWords();
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(words));
        } catch (e) {
            console.warn('[Diff] localStorage plein, snapshot non sauvegardé');
        }
    }

    function highlightDiffs() {
        let prevWords;
        try {
            prevWords = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
        } catch { prevWords = null; }

        if (!prevWords || prevWords.length === 0) return;

        const { words: currWords, nodeMap } = captureWords();
        const ops = computeDiff(prevWords, currWords);

        // Marquer les indices "add" et "del"
        const changedCurr = new Set();
        for (const op of ops) {
            if (op.type === 'add') changedCurr.add(op.bIdx);
        }

        // Regrouper les indices consécutifs en plages
        const ranges = [];
        let rangeStart = -1;
        const sorted = [...changedCurr].sort((a, b) => a - b);
        for (const idx of sorted) {
            if (rangeStart === -1) rangeStart = idx;
            if (idx === sorted[sorted.indexOf(idx) + 1] - 1) continue;
            ranges.push([rangeStart, idx]);
            rangeStart = -1;
        }
        if (rangeStart !== -1) ranges.push([rangeStart, sorted[sorted.length - 1]]);

        // Appliquer le highlight sur les text nodes
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let node;
        let nodeIdx = 0;

        while ((node = walker.nextNode())) {
            const text = node.textContent;
            if (!text.trim()) continue;

            const map = nodeMap[nodeIdx];
            if (!map) { nodeIdx++; continue; }

            // Vérifier si ce node contient des mots changés
            const hasChange = ranges.some(([s, e]) => s < map.wordEnd && e >= map.wordStart);

            if (hasChange) {
                highlightTextNode(node, prevWords, currWords, nodeMap, nodeIdx);
            }
            nodeIdx++;
        }
    }

    function highlightTextNode(node, prevWords, currWords, nodeMap, nodeIdx) {
        const map = nodeMap[nodeIdx];
        const text = node.textContent;
        const tokens = text.split(/(\s+)/);

        // Reconstruire avec surlignage
        const frag = document.createDocumentFragment();
        let wordIdx = map.wordStart;
        let inHighlight = false;
        let hlFrag = document.createDocumentFragment();

        for (const token of tokens) {
            if (token.trim()) {
                const isChanged = isWordChanged(wordIdx, prevWords, currWords);
                if (isChanged && !inHighlight) {
                    if (hlFrag.childNodes.length) frag.appendChild(hlFrag);
                    hlFrag = createHighlightSpan();
                    inHighlight = true;
                } else if (!isChanged && inHighlight) {
                    frag.appendChild(hlFrag);
                    hlFrag = document.createDocumentFragment();
                    inHighlight = false;
                }
                (inHighlight ? hlFrag : frag).appendChild(document.createTextNode(token));
                wordIdx++;
            } else {
                (inHighlight ? hlFrag : frag).appendChild(document.createTextNode(token));
            }
        }
        if (inHighlight && hlFrag.childNodes.length) frag.appendChild(hlFrag);

        node.textContent = '';
        node.appendChild(frag);
    }

    function isWordChanged(currIdx, prevWords, currWords) {
        // Un mot est "changé" s'il n'est pas dans le LCS
        // Approximation rapide : comparer avec le mot à la même position dans l'ancien
        // Pour la précision, on re-utilise le diff, mais c'est coûteux.
        // On fait un check simple : le mot existe-t-il dans prevWords à une position proche ?
        const word = currWords[currIdx];
        const window = 3;
        const start = Math.max(0, currIdx - window);
        const end = Math.min(prevWords.length, currIdx + window + 1);
        for (let i = start; i < end; i++) {
            if (prevWords[i] === word) return false;
        }
        return true;
    }

    function createHighlightSpan() {
        const span = document.createElement('span');
        span.style.cssText = 'background: #ffe066; border-radius: 2px; padding: 0 1px; transition: background 2s;';
        // Fade out après 5s pour ne pas gêner la lecture
        setTimeout(() => { span.style.background = 'transparent'; }, 5000);
        return span;
    }

    // ═══════════════════════════════════════════
    // Init
    // ═══════════════════════════════════════════
    initWakeLock();
    highlightDiffs();  // compare avec l'avant-reload
    saveSnapshot();    // sauvegarde pour le prochain reload

    setInterval(() => { window.location.reload(); }, 300_000);
})();
