// ==UserScript==
// @name         LeetCode C# Trace
// @namespace    https://leetcode.com/
// @version      0.1.0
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
    const codePane = '#editor .monaco-editor';
    const traceLine = /^([\t ]*)(?:\/\/[\t ]*)?(\[System\.Diagnostics\.Conditional\("DEBUG"\)\][\t ]*\/\/[\t ]*lc-trace[\t ]*)$/;
    const helper = `static class c
{
    [System.Diagnostics.Conditional("DEBUG")] // lc-trace
    public static void w(params object[] args) =>
        System.Console.WriteLine(string.Join(" ", args));
}`;
    let pending = false;

    function solutionEditor() {
        if (!/^\/problems\/[^/]+(?:\/|$)/.test(location.pathname)) return null;

        const editors = unsafeWindow.monaco?.editor?.getEditors?.() ?? [];
        const candidates = editors.filter(editor =>
            editor.getDomNode()?.matches(codePane) &&
            editor.getModel()?.getLanguageId() === 'csharp');
        return candidates.length === 1 ? candidates[0] : null;
    }

    function markedLines(model) {
        const lines = [];
        for (let line = 1; line <= model.getLineCount(); line++) {
            const original = model.getLineContent(line);
            const match = traceLine.exec(original);
            if (match) lines.push({ line, original, indent: match[1], attribute: match[2] });
        }
        return lines;
    }

    function edit(editor, line, startColumn, endColumn, text) {
        editor.pushUndoStop();
        const changed = editor.executeEdits('leetcode-csharp-trace', [{
            range: { startLineNumber: line, startColumn, endLineNumber: line, endColumn },
            text,
        }]);
        editor.pushUndoStop();
        return changed;
    }

    function report(message) {
        window.alert(`LeetCode C# Trace\n${message}`);
    }

    function disabled(button) {
        return button.disabled || button.getAttribute('aria-disabled') === 'true';
    }

    function handleAction(event, action, button) {
        const editor = solutionEditor();
        const model = editor?.getModel();
        if (!model) return;

        const lines = markedLines(model);
        if (lines.length === 0) return;

        event.preventDefault();
        event.stopImmediatePropagation();
        if (pending || event.repeat || disabled(button)) return;
        if (lines.length !== 1) {
            report('Keep exactly one attribute marked with // lc-trace.');
            return;
        }

        const { line, original, indent, attribute } = lines[0];
        const prefix = action === 'run' ? '// ' : '';
        const next = `${indent}${prefix}${attribute}`;
        if (original !== next && !edit(editor, line, 1, original.length + 1, next)) {
            report('Could not switch the trace attribute.');
            return;
        }

        const path = location.pathname;
        const version = model.getVersionId();
        pending = true;

        // Give the page a turn to process Monaco's change event before replaying the click.
        window.setTimeout(() => {
            try {
                if (location.pathname !== path) return;
                if (solutionEditor()?.getModel() !== model || model.getVersionId() !== version ||
                    model.getLineContent(line) !== next) {
                    report('The editor changed. Click Run or Submit again.');
                    return;
                }

                const currentButton = document.querySelector(buttons[action]);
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
        for (const [action, selector] of Object.entries(buttons)) {
            const button = event.target.closest(selector);
            if (button) {
                handleAction(event, action, button);
                return;
            }
        }
    }, true);

    window.addEventListener('keydown', event => {
        if (!event.isTrusted || event.isComposing || !(event.metaKey || event.ctrlKey)) return;
        if (event.target instanceof Element &&
            event.target.closest('input, textarea, [contenteditable="true"]') &&
            !event.target.closest('#editor')) return;

        for (const [action, selector] of Object.entries(buttons)) {
            const button = document.querySelector(selector);
            if (button && matchesShortcut(event, button)) {
                handleAction(event, action, button);
                return;
            }
        }
    }, true);

    GM_registerMenuCommand('Insert C# trace helper', () => {
        const editor = solutionEditor();
        const model = editor?.getModel();
        if (!model) {
            report('Open a LeetCode problem in the C# editor first.');
            return;
        }
        if (markedLines(model).length) {
            report('The marked trace helper is already installed in this solution.');
            return;
        }
        if (/\bclass\s+c\b/.test(model.getValue())) {
            report('Class c already exists. Add // lc-trace to its fully qualified DEBUG attribute.');
            return;
        }

        const line = model.getLineCount();
        const column = model.getLineMaxColumn(line);
        const separator = column === 1 ? '\n' : '\n\n';
        if (!edit(editor, line, column, column, `${separator}${helper}\n`)) {
            report('Could not insert the trace helper.');
        }
    });
})();
