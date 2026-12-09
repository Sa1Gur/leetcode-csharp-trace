# LeetCode C# Trace

A Tampermonkey userscript that switches C# trace calls on for **Run** and off for **Submit**. It edits a single marked attribute in the code editor, then invokes LeetCode’s original button. After Submit, tracing stays off until the next Run.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open **Create a new script** in Tampermonkey, paste the contents of [`leetcode-csharp-trace.user.js`](./leetcode-csharp-trace.user.js), and save.
3. Reload a problem page on `leetcode.com`, select **C#**, and choose **Insert C# trace helper** from Tampermonkey’s menu.
4. Add `c.w(...)` calls in the solution and use the standard **Run** and **Submit** controls.

## Examples

The menu appends this helper at the end of the editor. If you already have `c.w`, add `// lc-trace` to its fully qualified `Conditional` attribute as shown here.

```csharp
static class c
{
    [System.Diagnostics.Conditional("DEBUG")] // lc-trace
    public static void w(params object[] args) =>
        System.Console.WriteLine(string.Join(" ", args));
}
```

Log the state of a sliding window or format a collection inside the call.

```csharp
c.w($"left={left}", $"right={right}", $"sum={sum}");
c.w("window", string.Join(", ", window));
```

Run comments out the attribute. Submit restores it. When `DEBUG` is absent at the call site, C# omits the call and the runtime evaluation of its arguments, including the `string.Join` above. Keep any logic required by the solution outside of trace arguments. [C# language reference](https://learn.microsoft.com/en-us/dotnet/csharp/language-reference/attributes/general#conditional-attribute)

For a quick example, use `target = 7` and `nums = [2,4,3]` in [209. Minimum Size Subarray Sum](https://leetcode.com/problems/minimum-size-subarray-sum/). Log each window before shrinking it. The expected result is `2`, and the trace should include the window from index `1` to `2` with sum `7`.

## Compatibility and limitations

- The script targets `leetcode.com` problem pages with a single identifiable C# editor. It supports the Monaco API when exposed and can also locate CodeMirror 5 and 6 instances. It uses LeetCode’s button identifiers when available and can recognize a unique Run and Submit pair near the editor. An unsupported layout can leave the native action active.
- On Android, a device test of 0.1.1 reported that Monaco’s API was unavailable. The CodeMirror integration is covered by local tests. It still needs an Android device check. If **Insert C# trace helper** cannot locate an editable C# editor, its message lists the visible editor types and Monaco API availability.
- Use one marked attribute. On solutions without the marker, the controls follow LeetCode’s normal behavior. When the script intercepts a button, it waits one browser turn after editing before invoking that button.
- Omission depends on `DEBUG` being absent. The manual `#if DEBUG` and `#if RELEASE` probes reported both symbols absent in Run and Submit. Compiler settings can change.
- LeetCode allows diagnostic stdout for Run and recommends removing it before Submit. Other `Console.WriteLine` calls still execute as written. [LeetCode Help Center](https://support.leetcode.com/hc/en-us/articles/360011834194-Am-I-allowed-to-print-something-to-stdout)

## Local checks

From the repository root, run the following with Node.js. The suite uses Node’s built-in test runner and was checked with Node.js 24.

```sh
node --check leetcode-csharp-trace.user.js
node --test
```

The browser fixture loads the actual userscript and exercises the menu, click and keyboard handlers, marker selection, double-click suppression, and cancellation when the editor changes. It also exercises mobile-style controls without desktop identifiers, a visible Monaco model without an editor instance, and CodeMirror with no Monaco API. With the .NET 10 SDK installed, a compiler test runs the C# source captured by the simulated Run and Submit buttons. It checks both stdout and whether an argument expression runs. The compiler test is skipped when the SDK is unavailable.

## Live LeetCode status

The LeetCode problem page was inspected for its Run and Submit selectors and Mac keyboard shortcuts. The manual compiler-symbol probes above were done separately. The userscript’s authenticated Run and Submit flow has not been verified on LeetCode.

For that check, use a C# solution with `c.w("trace probe")`. Use Run to check stdout and the commented attribute. Use Submit to check that the stored submission source has the active attribute, then use Run again to check that tracing switches back on. On the first live run, verify the resulting source because the site may process editor updates asynchronously.
