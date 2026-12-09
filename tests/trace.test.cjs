const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { execFileSync, spawnSync } = require('node:child_process');

const script = fs.readFileSync(path.join(__dirname, '../leetcode-csharp-trace.user.js'), 'utf8');
const marker = '    [System.Diagnostics.Conditional("DEBUG")] // lc-trace';
const helper = ['static class c', '{', marker, '    public static void w(params object[] args) {}', '}'];
const initial = ['public class Solution {}', '', ...helper].join('\r\n');
const traced = initial.replace(marker, '    // ' + marker.trimStart());

function fixture({ source = initial, language = 'csharp', mobile = false, modelsOnly = false,
    firefox = false, secondEditor = null, exposeMonaco = true, codeMirror = null } = {}) {
    let version = 1;
    let frameworkCode = source;
    let allowsEdits = true;
    let menu;
    const listeners = {};
    const queue = [];
    const calls = [];
    const alerts = [];
    const edits = [];
    let clones = 0;
    const location = { pathname: '/problems/two-sum/description/' };
    class Element {
        constructor(selectors = [], attrs = {}, parentElement = null, visible = true) {
            this.selectors = selectors;
            this.attrs = attrs;
            this.parentElement = parentElement;
            this.visible = visible;
            this.children = [];
            this.isConnected = true;
            parentElement?.children.push(this);
        }

        matches(selector) {
            return this.selectors.includes(selector);
        }

        closest(selector) {
            return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null;
        }

        getAttribute(name) {
            return this.attrs[name] ?? null;
        }

        getClientRects() {
            return this.visible ? [1] : [];
        }

        querySelectorAll(selector) {
            return this.children.flatMap(child => [
                ...(child.matches(selector) ? [child] : []),
                ...child.querySelectorAll(selector),
            ]);
        }

        querySelector(selector) {
            return this.querySelectorAll(selector)[0] ?? null;
        }

        contains(element) {
            return this === element || this.children.some(child => child.contains(element));
        }
    }

    const body = new Element();
    const panel = new Element(mobile ? [] : ['#editor'], {}, body);
    const rootSelector = codeMirror === 5 ? '.CodeMirror' : codeMirror ? '.cm-editor' : '.monaco-editor';
    const rootSelectors = codeMirror ? [rootSelector, '.CodeMirror, .cm-editor'] : [rootSelector];
    const root = new Element(rootSelectors, { 'data-uri': 'inmemory://model/1' }, panel);
    function positionAt(offset) {
        const lines = source.slice(0, offset).split(/\r?\n/);
        return { lineNumber: lines.length, column: lines.at(-1).length + 1 };
    }
    const model = {
        uri: 'inmemory://model/1',
        getLanguageId: () => language,
        getPositionAt: positionAt,
        getVersionId: () => version,
        getValue: () => source,
        pushStackElement() {},
        pushEditOperations(_selections, operations) {
            applyEdits('model', operations);
        },
    };

    function applyEdits(name, [{ range, text }]) {
        if (!allowsEdits) return false;
        edits.push({ name, range, text });
        const eol = source.includes('\r\n') ? '\r\n' : '\n';
        const lines = source.split(/\r?\n/);
        const index = range.startLineNumber - 1;
        lines[index] = lines[index].slice(0, range.startColumn - 1) +
            text.replace(/\n/g, eol) + lines[index].slice(range.endColumn - 1);
        setSource(lines.join(eol));
        return true;
    }

    function setSource(next) {
        source = next;
        version++;
        // Model updates and the page's own snapshot are separate steps.
        queue.push(() => { frameworkCode = source; });
    }

    const editor = {
        getDomNode: () => root,
        getModel: () => model,
        pushUndoStop() {},
        executeEdits: applyEdits,
    };
    const models = [model];
    const editors = [editor];
    if (secondEditor) {
        const other = new Element(['.monaco-editor'], { 'data-uri': 'inmemory://model/2' },
            body, secondEditor === 'visible');
        const otherModel = { uri: 'inmemory://model/2', getLanguageId: () => 'csharp' };
        models.push(otherModel);
        editors.push({ getDomNode: () => other, getModel: () => otherModel });
    }
    const editorApi = { getModels: () => models };
    if (!modelsOnly) editorApi.getEditors = () => editors;
    const page = exposeMonaco && !codeMirror ? { monaco: { editor: editorApi } } : {};

    if (codeMirror) {
        const control = new Element(['[data-e2e-locator="lang-selector-button"]'], {}, panel);
        control.textContent = language === 'csharp' ? 'C#' : 'Python';
    }
    if (codeMirror === 5) {
        root.wrappedJSObject = { CodeMirror: {
            getOption: name => name === 'mode' ? 'text/plain' : false,
            getValue: () => source,
            changeGeneration: () => version,
            posFromIndex: offset => offset,
            replaceRange: (text, from, to) => setSource(source.slice(0, from) + text + source.slice(to)),
        } };
    } else if (codeMirror) {
        const content = new Element(['.cm-content[contenteditable="true"]'], {}, root);
        const view = {
            state: { doc: { toString: () => source }, lineBreak: '\n' },
            dispatch({ changes: { from, to, insert } }) {
                setSource(source.slice(0, from) + insert + source.slice(to));
                this.state.doc = { toString: () => source };
            },
        };
        content.wrappedJSObject = codeMirror === 'legacy-6'
            ? { cmView: { rootView: { view } } }
            : { cmTile: { root: { view } } };
    }

    const buttons = {};
    for (const action of ['run', 'submit']) {
        const selectors = ['button, [role="button"]'];
        if (!mobile) selectors.push('button[data-e2e-locator="console-' + action + '-button"]');
        const button = new Element(selectors, {
            'aria-keyshortcuts': action === 'run' ? "Meta+'" : 'Meta+Enter',
        }, mobile ? panel : body);
        button.textContent = action === 'run' ? 'Run' : 'Submit';
        button.click = () => {
            const event = { isTrusted: false, target: button };
            listeners.click(event);
            calls.push({ action, source: frameworkCode });
        };
        buttons[action] = button;
    }
    const unrelated = new Element(['button, [role="button"]'], {}, body);
    unrelated.textContent = 'Submit';
    unrelated.click = () => { calls.push({ action: 'unrelated', source: frameworkCode }); };
    buttons.unrelated = unrelated;

    vm.runInNewContext(script, {
        location,
        Element,
        document: { body, querySelectorAll: selector => body.querySelectorAll(selector) },
        unsafeWindow: page,
        cloneInto: firefox ? (value, target) => {
            assert.equal(target, page);
            clones++;
            return structuredClone(value);
        } : undefined,
        GM_registerMenuCommand: (name, callback) => {
            assert.equal(name, 'Insert C# trace helper');
            menu = callback;
        },
        window: {
            alert: message => alerts.push(message),
            setTimeout: callback => queue.push(callback),
            getComputedStyle: () => ({ visibility: 'visible' }),
            addEventListener: (type, callback, capture) => {
                assert.equal(capture, true);
                listeners[type] = callback;
            },
        },
    });

    return {
        get source() { return source; },
        get clones() { return clones; },
        location, calls, alerts, edits,
        disallowEdits: () => { allowsEdits = false; },
        bumpVersion: () => { version++; },
        flush: () => { while (queue.length) queue.shift()(); },
        insert: menu,
        trigger(action, type = 'click', extra = {}) {
            const button = buttons[action];
            const event = {
                isTrusted: true,
                target: button,
                key: action === 'run' ? "'" : 'Enter',
                metaKey: true,
                ctrlKey: false,
                altKey: false,
                shiftKey: false,
                preventDefault() { this.prevented = true; },
                stopImmediatePropagation() { this.stopped = true; },
                ...extra,
            };
            listeners[type](event);
            if (!event.stopped) button.click();
            return event;
        },
    };
}

test('Run and the Submit shortcut use the updated source once per action', () => {
    const browser = fixture();
    assert.equal(browser.trigger('run').prevented, true);
    assert.equal(browser.calls.length, 0);
    browser.trigger('run');
    browser.flush();
    assert.deepEqual(browser.calls, [{ action: 'run', source: traced }]);
    assert.equal(browser.source, traced);

    assert.equal(browser.trigger('submit', 'keydown').stopped, true);
    browser.flush();
    assert.deepEqual(browser.calls[1], { action: 'submit', source: initial });
    assert.equal(browser.source, initial);
    assert.equal(browser.edits.length, 2);

    browser.trigger('submit');
    browser.flush();
    assert.equal(browser.edits.length, 2);
});

test('unmarked C# and other languages use the native action', () => {
    for (const [source, language] of [['class Solution {}', 'csharp'], [initial, 'python']]) {
        const browser = fixture({ source, language });
        assert.equal(browser.trigger('submit').prevented, undefined);
        assert.equal(browser.edits.length, 0);
        assert.deepEqual(browser.calls, [{ action: 'submit', source }]);
    }
});

test('the menu inserts one helper and the Run shortcut enables it', () => {
    const browser = fixture({ source: 'public class Solution {}\r\n' });
    browser.insert();
    browser.flush();
    assert.match(browser.source, /class Solution \{\}\r\n\r\nstatic class c/);
    assert.ok(browser.source.includes(marker));

    const insertedSource = browser.source;
    browser.insert();
    assert.equal(browser.source, insertedSource);
    assert.match(browser.alerts[0], /already installed/);

    browser.trigger('run', 'keydown');
    browser.flush();
    assert.match(browser.calls[0].source, /\/\/ \[System\.Diagnostics\.Conditional/);
});

test('mobile menu and buttons work with a visible model and no desktop selectors', () => {
    const browser = fixture({
        source: 'public class Solution {}', mobile: true, modelsOnly: true,
        firefox: true, secondEditor: 'hidden',
    });
    browser.insert();
    browser.flush();
    const inserted = browser.source;
    assert.ok(inserted.includes(marker));

    assert.equal(browser.trigger('run').prevented, true);
    browser.flush();
    assert.deepEqual(browser.calls[0], {
        action: 'run', source: inserted.replace(marker, '    // ' + marker.trimStart()),
    });

    assert.equal(browser.trigger('unrelated').prevented, undefined);
    assert.equal(browser.edits.length, 2);
    assert.equal(browser.trigger('submit').prevented, true);
    browser.flush();
    assert.deepEqual(browser.calls[2], { action: 'submit', source: inserted });
    assert.equal(browser.clones, 3);
    assert.ok(browser.edits.every(operation => operation.name === 'model'));
    assert.deepEqual(browser.alerts, []);
});

test('ambiguous C# editors stay untouched and a missing Monaco API is reported', () => {
    const ambiguous = fixture({ mobile: true, secondEditor: 'visible' });
    ambiguous.insert();
    assert.equal(ambiguous.edits.length, 0);
    assert.match(ambiguous.alerts[0], /identify one editable C# editor/);
    assert.equal(ambiguous.trigger('submit').prevented, undefined);

    const unavailable = fixture({ mobile: true, exposeMonaco: false });
    unavailable.insert();
    assert.equal(unavailable.edits.length, 0);
    assert.match(unavailable.alerts[0], /Monaco API: missing.*Monaco 1, CodeMirror 5 0, CodeMirror 6 0/);
});

test('CodeMirror 5 and 6 support the menu, Run and Submit without a Monaco global', () => {
    for (const codeMirror of [5, 6, 'legacy-6']) {
        const browser = fixture({ source: 'public class Solution {}', mobile: true, codeMirror, firefox: true });
        browser.insert();
        browser.flush();
        const inserted = browser.source;
        assert.ok(inserted.includes(marker));

        browser.trigger('run');
        browser.flush();
        browser.trigger('submit');
        browser.flush();
        assert.deepEqual(browser.calls, [
            { action: 'run', source: inserted.replace(marker, '    // ' + marker.trimStart()) },
            { action: 'submit', source: inserted },
        ]);
        assert.deepEqual(browser.alerts, []);
        if (codeMirror !== 5) assert.equal(browser.clones, 3);
    }

    const python = fixture({ mobile: true, codeMirror: 6, language: 'python' });
    python.insert();
    assert.equal(python.source, initial);
    assert.equal(python.trigger('submit').prevented, undefined);
});

test('duplicate markers or a failed edit cancel the action', () => {
    const duplicate = fixture({ source: initial + '\r\n' + marker });
    duplicate.trigger('run');
    duplicate.flush();
    assert.equal(duplicate.calls.length, 0);
    assert.equal(duplicate.edits.length, 0);
    assert.match(duplicate.alerts[0], /exactly one/);

    const failedEdit = fixture({ source: traced });
    failedEdit.disallowEdits();
    failedEdit.trigger('submit');
    failedEdit.flush();
    assert.equal(failedEdit.calls.length, 0);
    assert.match(failedEdit.alerts[0], /Could not switch/);
});

test('navigation or a concurrent edit cancels the queued action', () => {
    const navigation = fixture();
    navigation.trigger('run');
    navigation.location.pathname = '/problems/valid-parentheses/description/';
    navigation.flush();
    assert.equal(navigation.calls.length, 0);

    const concurrent = fixture();
    concurrent.trigger('run');
    concurrent.bumpVersion();
    concurrent.flush();
    assert.equal(concurrent.calls.length, 0);
    assert.match(concurrent.alerts[0], /editor changed/);
});

test('the generated C# traces only in the Run version', context => {
    const installedSdks = spawnSync('dotnet', ['--list-sdks'], { encoding: 'utf8', timeout: 10000 });
    if (installedSdks.error?.code === 'ENOENT' ||
        (installedSdks.status === 0 && !/^10\.0\./m.test(installedSdks.stdout))) {
        context.skip('Requires the .NET 10 SDK');
        return;
    }
    assert.equal(installedSdks.status, 0, installedSdks.error?.message ?? installedSdks.stderr);

    const browser = fixture({ source: `public class Solution
{
    public static int Solve()
    {
        c.w("trace", FormatTrace());
        return 42;
    }

    static int FormatTrace()
    {
        System.Console.WriteLine("argument evaluated");
        return 42;
    }
}` });
    browser.insert();
    browser.trigger('run');
    browser.flush();
    browser.trigger('submit');
    browser.flush();
    assert.deepEqual(browser.calls.map(call => call.action), ['run', 'submit']);

    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'leetcode-trace-test-'));
    context.after(() => fs.rmSync(project, { recursive: true, force: true }));
    fs.writeFileSync(path.join(project, 'Probe.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
  </PropertyGroup>
</Project>
`);
    fs.writeFileSync(path.join(project, 'NuGet.Config'), '<configuration><packageSources><clear /></packageSources></configuration>');
    const [run, submit] = browser.calls;
    fs.writeFileSync(path.join(project, 'Run.cs'), `namespace RunVersion;\n${run.source}`);
    fs.writeFileSync(path.join(project, 'Submit.cs'), `namespace SubmitVersion;\n${submit.source}`);
    fs.writeFileSync(path.join(project, 'Program.cs'), `System.Console.WriteLine("Run");
System.Console.WriteLine(RunVersion.Solution.Solve());
System.Console.WriteLine("Submit");
System.Console.WriteLine(SubmitVersion.Solution.Solve());
`);

    const cliOptions = { cwd: project, encoding: 'utf8', timeout: 60000 };
    execFileSync('dotnet', ['build', '-c', 'Release', '-p:DefineConstants=', '--nologo'], cliOptions);
    const stdout = execFileSync('dotnet', ['bin/Release/net10.0/Probe.dll'], cliOptions);
    assert.equal(stdout.replace(/\r\n/g, '\n'), 'Run\nargument evaluated\ntrace 42\n42\nSubmit\n42\n');
});
