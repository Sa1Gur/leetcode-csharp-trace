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

function fixture({ source = initial, language = 'csharp' } = {}) {
    let version = 1;
    let frameworkCode = source;
    let allowsEdits = true;
    let menu;
    const listeners = {};
    const queue = [];
    const calls = [];
    const alerts = [];
    const edits = [];
    const location = { pathname: '/problems/two-sum/description/' };
    class Element {
        closest(selector) {
            return this.selector === selector ? this : null;
        }
    }

    const model = {
        getLanguageId: () => language,
        getLineCount: () => source.split(/\r?\n/).length,
        getLineContent: line => source.split(/\r?\n/)[line - 1],
        getLineMaxColumn: line => model.getLineContent(line).length + 1,
        getVersionId: () => version,
        getValue: () => source,
    };
    const editor = {
        getDomNode: () => ({ matches: selector => selector === '#editor .monaco-editor' }),
        getModel: () => model,
        pushUndoStop() {},
        executeEdits(name, [{ range, text }]) {
            if (!allowsEdits) return false;
            edits.push({ name, range, text });
            const eol = source.includes('\r\n') ? '\r\n' : '\n';
            const lines = source.split(/\r?\n/);
            const index = range.startLineNumber - 1;
            lines[index] = lines[index].slice(0, range.startColumn - 1) +
                text.replace(/\n/g, eol) + lines[index].slice(range.endColumn - 1);
            source = lines.join(eol);
            version++;
            // Model updates and the page's own snapshot are separate steps.
            queue.push(() => { frameworkCode = source; });
            return true;
        },
    };
    const editorApi = { getEditors: () => [editor] };
    const buttons = {};
    for (const action of ['run', 'submit']) {
        const button = new Element();
        button.selector = 'button[data-e2e-locator="console-' + action + '-button"]';
        button.getAttribute = attr => attr === 'aria-keyshortcuts'
            ? action === 'run' ? "Meta+'" : 'Meta+Enter'
            : null;
        button.click = () => {
            const event = { isTrusted: false, target: button };
            listeners.click(event);
            calls.push({ action, source: frameworkCode });
        };
        buttons[button.selector] = button;
    }

    vm.runInNewContext(script, {
        location,
        Element,
        document: { querySelector: selector => buttons[selector] ?? null },
        unsafeWindow: { monaco: { editor: editorApi } },
        GM_registerMenuCommand: (name, callback) => {
            assert.equal(name, 'Insert C# trace helper');
            menu = callback;
        },
        window: {
            alert: message => alerts.push(message),
            setTimeout: callback => queue.push(callback),
            addEventListener: (type, callback, capture) => {
                assert.equal(capture, true);
                listeners[type] = callback;
            },
        },
    });

    return {
        get source() { return source; },
        location, calls, alerts, edits,
        disallowEdits: () => { allowsEdits = false; },
        bumpVersion: () => { version++; },
        flush: () => { while (queue.length) queue.shift()(); },
        insert: menu,
        trigger(action, type = 'click', extra = {}) {
            const button = buttons['button[data-e2e-locator="console-' + action + '-button"]'];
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
