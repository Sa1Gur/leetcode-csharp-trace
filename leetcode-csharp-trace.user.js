// ==UserScript==
// @name         LeetCode C# Trace
// @namespace    https://leetcode.com/
// @version      0.1.1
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
    const traceLine = /^([\t ]*)(?:\/\/[\t ]*)?(\[System\.Diagnostics\.Conditional\("DEBUG"\)\][\t ]*\/\/[\t ]*lc-trace[\t ]*)$/;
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

    function solutionEditor() {
        const api = unsafeWindow.monaco?.editor;
        if (!isProblemPage() || !api) return null;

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
            if (model?.getLanguageId() === 'csharp') candidates.push({ root, editor, model });
        }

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

    function markedLines(model) {
        const lines = [];
        for (let line = 1; line <= model.getLineCount(); line++) {
            const original = model.getLineContent(line);
            const match = traceLine.exec(original);
            if (match) lines.push({ line, original, indent: match[1], attribute: match[2] });
        }
        return lines;
    }

    function edit({ editor, model }, line, startColumn, endColumn, text) {
        const operations = [{
            range: { startLineNumber: line, startColumn, endLineNumber: line, endColumn },
            text,
        }];
        // Firefox's userscript world needs objects cloned into the page's compartment.
        const edits = typeof cloneInto === 'function' ? cloneInto(operations, unsafeWindow) : operations;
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
        const { model } = solution;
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
        if (original !== next && !edit(solution, line, 1, original.length + 1, next)) {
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
                const current = solutionEditor();
                if (current?.model !== model || model.getVersionId() !== version ||
                    model.getLineContent(line) !== next) {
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
            else if (!unsafeWindow.monaco?.editor) report('The page does not expose the Monaco editor yet. Open the Code panel and try again.');
            else report('Could not identify one visible C# editor. Check that the Code panel is open and C# is selected.');
            return;
        }
        const { model } = solution;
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
        if (!edit(solution, line, column, column, `${separator}${helper}\n`)) {
            report('Could not insert the trace helper.');
        }
    });
})();
