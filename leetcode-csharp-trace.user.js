// ==UserScript==
// @name         LeetCode C# Trace
// @namespace    https://leetcode.com/
// @version      0.1.2
// @description  Enable C# trace calls on Run and disable them on Submit.
// @match        https://leetcode.com/*
// @run-at       document-start
// @noframes
// @grant        GM_registerMenuCommand
// @grant        unsafeWindow
// @sandbox      JavaScript
// ==/UserScript==

(() => {
    'use strict';

    const buttons = {
        run: 'button[data-e2e-locator="console-run-button"]',
        submit: 'button[data-e2e-locator="console-submit-button"]',
    };
    const actions = Object.keys(buttons);
    const buttonSelector = 'button, [role="button"]';
    const traceLine = /^([\t ]*)(?:\/\/[\t ]*)?(\[System\.Diagnostics\.Conditional\("DEBUG"\)\][\t ]*\/\/[\t ]*lc-trace[\t ]*)$/gm;
    const helper = `static class c
{
    [System.Diagnostics.Conditional("DEBUG")] // lc-trace
    public static void w(params object[] args) =>
        System.Console.WriteLine(string.Join(" ", args));
}`;
    let pending = false;

    function isProblemPage() {
        return /^\/problems\/[^/]+(?:\/|$)/.test(location.pathname);
    }

    function isVisible(element) {
        return element.isConnected && element.getClientRects().length > 0 &&
            window.getComputedStyle(element).visibility === 'visible';
    }

    function monacoEditors(api) {
        const editors = Array.from(api.getEditors?.() ?? []);
        const models = Array.from(api.getModels?.() ?? []);
        const candidates = [];
        for (const root of document.querySelectorAll('.monaco-editor')) {
            if (!isVisible(root) || root.closest('.monaco-diff-editor') ||
                root.getAttribute('aria-readonly') === 'true' ||
                root.querySelector('[aria-readonly="true"]')) continue;

            const editor = editors.find(candidate => candidate.getDomNode() === root);
            const readOnly = api.EditorOption?.readOnly;
            if (editor && readOnly !== undefined && editor.getOption(readOnly)) continue;

            // Some layouts expose the model without its standalone editor instance.
            const uri = root.getAttribute('data-uri');
            const model = editor?.getModel() ?? models.find(candidate => candidate.uri.toString() === uri);
            if (model?.getLanguageId() === 'csharp') {
                candidates.push({
                    root,
                    identity: model,
                    read: () => model.getValue(),
                    revision: () => model.getVersionId(),
                    replace: (from, to, text) => editMonaco(editor, model, from, to, text),
                });
            }
        }
        return candidates;
    }

    function pageObject(value) {
        return typeof cloneInto === 'function' ? cloneInto(value, unsafeWindow) : value;
    }

    function hasCsharpSelector(root) {
        for (let panel = root.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
            const language = Array.from(panel.querySelectorAll('[data-e2e-locator="lang-selector-button"]')).filter(isVisible);
            if (language.length) return language.length === 1 && language[0].textContent.trim() === 'C#';

            const controls = Array.from(panel.querySelectorAll(buttonSelector)).filter(isVisible);
            if (controls.some(button => button.textContent.trim() === 'C#')) return true;
        }
        return false;
    }

    function codeMirrorEditors() {
        const candidates = [];
        for (const root of document.querySelectorAll('.CodeMirror, .cm-editor')) {
            if (!isVisible(root)) continue;

            if (root.matches('.CodeMirror')) {
                const editor = (root.wrappedJSObject ?? root).CodeMirror;
                if (!editor || editor.getOption('readOnly')) continue;
                const mode = editor.getOption('mode');
                if (mode !== 'text/x-csharp' && mode !== 'csharp' && !hasCsharpSelector(root)) continue;

                candidates.push({
                    root,
                    identity: editor,
                    read: () => editor.getValue('\n'),
                    revision: () => editor.changeGeneration(),
                    replace(from, to, text) {
                        const before = editor.changeGeneration();
                        editor.replaceRange(text, editor.posFromIndex(from), editor.posFromIndex(to), '+lc-trace');
                        return editor.changeGeneration() !== before;
                    },
                });
                continue;
            }

            const content = root.querySelector('.cm-content[contenteditable="true"]');
            if (!content || !hasCsharpSelector(root)) continue;
            const node = content.wrappedJSObject ?? content;
            // CodeMirror 6 has used both DOM representations for locating its view.
            const view = node.cmTile?.root?.view ?? node.cmView?.rootView?.view;
            if (!view?.state?.doc || view.state.readOnly) continue;

            candidates.push({
                root,
                identity: view,
                read: () => view.state.doc.toString(),
                revision: () => view.state.doc,
                replace(from, to, text) {
                    const before = view.state.doc;
                    const insert = text.replace(/\n/g, view.state.lineBreak);
                    view.dispatch(pageObject({ changes: { from, to, insert } }));
                    return view.state.doc !== before;
                },
            });
        }
        return candidates;
    }

    function solutionEditor() {
        if (!isProblemPage()) return null;
        const api = unsafeWindow.monaco?.editor;
        const monaco = api ? monacoEditors(api) : [];
        const candidates = monaco.length ? monaco : codeMirrorEditors();

        const desktop = candidates.filter(candidate => candidate.root.closest('#editor'));
        const matching = desktop.length ? desktop : candidates;
        return matching.length === 1 ? matching[0] : null;
    }

    function buttonAction(button) {
        const knownAction = actions.find(action => button.matches(buttons[action]));
        if (knownAction) return knownAction;

        const label = (button.getAttribute('aria-label') || button.textContent).trim().toLowerCase();
        if (label === 'run' || label === 'run code') return 'run';
        if (label === 'submit') return 'submit';
        return null;
    }

    function actionButton(action, root) {
        const known = Array.from(document.querySelectorAll(buttons[action])).filter(isVisible);
        if (known.length === 1) return known[0];

        // A label alone is ambiguous. Find a single pair in the editor's surrounding panel.
        for (let panel = root.parentElement; panel && panel !== document.body; panel = panel.parentElement) {
            const run = [];
            const submit = [];
            for (const button of panel.querySelectorAll(buttonSelector)) {
                if (!isVisible(button)) continue;
                const candidate = buttonAction(button);
                if (candidate === 'run') run.push(button);
                if (candidate === 'submit') submit.push(button);
            }
            if (run.length === 1 && submit.length === 1) return action === 'run' ? run[0] : submit[0];
        }
        return null;
    }

    function markedLines(source) {
        return Array.from(source.matchAll(traceLine));
    }

    function editMonaco(editor, model, from, to, text) {
        const start = model.getPositionAt(from);
        const end = model.getPositionAt(to);
        const edits = pageObject([{
            range: {
                startLineNumber: start.lineNumber, startColumn: start.column,
                endLineNumber: end.lineNumber, endColumn: end.column,
            },
            text,
        }]);
        if (editor) {
            editor.pushUndoStop();
            const changed = editor.executeEdits('leetcode-csharp-trace', edits);
            editor.pushUndoStop();
            return changed;
        }

        const version = model.getVersionId();
        model.pushStackElement();
        model.pushEditOperations(null, edits, null);
        model.pushStackElement();
        return model.getVersionId() !== version;
    }

    function report(message) {
        window.alert(`LeetCode C# Trace\n${message}`);
    }

    function disabled(button) {
        return button.disabled || button.getAttribute('aria-disabled') === 'true';
    }

    function handleAction(event, action, button, solution) {
        const source = solution.read();
        const lines = markedLines(source);
        if (lines.length === 0) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        if (pending || event.repeat || disabled(button)) return;
        if (lines.length !== 1) {
            report('Keep exactly one attribute marked with // lc-trace.');
            return;
        }

        const [original, indent, attribute] = lines[0];
        const start = lines[0].index;
        const prefix = action === 'run' ? '// ' : '';
        const next = `${indent}${prefix}${attribute}`;
        if (original !== next) {
            const end = start + original.length;
            const expected = source.slice(0, start) + next + source.slice(end);
            if (!solution.replace(start, end, next) || solution.read() !== expected) {
                report('Could not switch the trace attribute.');
                return;
            }
        }

        const path = location.pathname;
        const version = solution.revision();
        pending = true;

        // Give the page a turn to process Monaco's change event before replaying the click.
        window.setTimeout(() => {
            try {
                if (location.pathname !== path) return;
                const current = solutionEditor();
                if (current?.identity !== solution.identity || current.revision() !== version) {
                    report('The editor changed. Click Run or Submit again.');
                    return;
                }

                const currentButton = isVisible(button) ? button : actionButton(action, current.root);
                if (!currentButton || disabled(currentButton)) {
                    report('The requested button is unavailable.');
                    return;
                }
                currentButton.click();
            } finally {
                pending = false;
            }
        }, 0);
    }

    function matchesShortcut(event, button) {
        const shortcuts = button.getAttribute('aria-keyshortcuts') ?? '';
        return shortcuts.split(/\s+/).some(shortcut => {
            const match = /^(Control|Ctrl|Meta)\+(.+)$/i.exec(shortcut);
            if (!match) return false;

            const wantsMeta = match[1].toLowerCase() === 'meta';
            const key = match[2].toLowerCase();
            return event.metaKey === wantsMeta && event.ctrlKey === !wantsMeta &&
                !event.altKey && !event.shiftKey && event.key.toLowerCase() === key;
        });
    }

    window.addEventListener('click', event => {
        // The original button's scripted click proceeds without a second edit.
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const button = event.target.closest(buttonSelector);
        const action = button && buttonAction(button);
        if (!action) return;

        const solution = solutionEditor();
        if (!solution || (!button.matches(buttons[action]) && actionButton(action, solution.root) !== button)) return;
        handleAction(event, action, button, solution);
    }, true);

    window.addEventListener('keydown', event => {
        if (!event.isTrusted || event.isComposing || !(event.metaKey || event.ctrlKey)) return;
        const solution = solutionEditor();
        if (!solution) return;
        if (event.target instanceof Element &&
            event.target.closest('input, textarea, [contenteditable="true"]') &&
            !solution.root.contains(event.target) && !event.target.closest('#editor')) return;

        for (const action of actions) {
            const button = actionButton(action, solution.root);
            if (button && matchesShortcut(event, button)) {
                handleAction(event, action, button, solution);
                return;
            }
        }
    }, true);

    GM_registerMenuCommand('Insert C# trace helper', () => {
        const solution = solutionEditor();
        if (!solution) {
            if (!isProblemPage()) report('Open a LeetCode problem first.');
            else {
                const count = selector => Array.from(document.querySelectorAll(selector)).filter(isVisible).length;
                const monaco = unsafeWindow.monaco?.editor ? 'available' : 'missing';
                report('Could not identify one editable C# editor. Open the Code panel and select C#.\n' +
                    `Monaco API: ${monaco}. Visible editors: Monaco ${count('.monaco-editor')}, ` +
                    `CodeMirror 5 ${count('.CodeMirror')}, CodeMirror 6 ${count('.cm-editor')}.`);
            }
            return;
        }
        const source = solution.read();
        if (markedLines(source).length) {
            report('The marked trace helper is already installed in this solution.');
            return;
        }
        if (/\bclass\s+c\b/.test(source)) {
            report('Class c already exists. Add // lc-trace to its fully qualified DEBUG attribute.');
            return;
        }

        const separator = !source || source.endsWith('\n') ? '\n' : '\n\n';
        if (!solution.replace(source.length, source.length, `${separator}${helper}\n`)) {
            report('Could not insert the trace helper.');
        }
    });
})();
