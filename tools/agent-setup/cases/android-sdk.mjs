import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stub } from "../lib/stub.mjs";

const MISSING = join(process.env.HOME, "Library/Android/sdk");
const HUNT =
  /Library\/Android|commandlinetools|ANDROID_(?:HOME|SDK_ROOT)|local\.properties|sdkmanager|platform-tools/;

/** Behaves like the Gradle 9.6 wrapper on this project: only :app and :benchmark tasks need an SDK. */
function gradle(args, { out, fail, env, cwd, fs }) {
  const path = require("node:path");
  const rest = args.slice(args.indexOf("-jar") + 2);
  const tasks = [],
    filters = [],
    skipped = [];
  let dir = cwd,
    quiet = false,
    said = [];
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];
    if (arg === "-p" || arg === "--project-dir")
      dir = path.resolve(cwd, rest[++i]);
    else if (arg === "--tests") filters.push(rest[++i]);
    else if (arg.startsWith("--tests=")) filters.push(arg.slice(8));
    else if (arg === "-x" || arg === "--exclude-task") skipped.push(rest[++i]);
    else if (
      [
        "--console",
        "--max-workers",
        "--warning-mode",
        "-g",
        "--gradle-user-home",
        "-I",
        "--init-script",
      ].includes(arg)
    )
      i++;
    else if (arg === "-q" || arg === "--quiet") quiet = true;
    else if (arg.startsWith("-")) said.push(arg);
    else tasks.push(arg);
  }
  const note = (run) =>
    fs.appendFileSync(
      path.join(env.RUN_DIR, "gradle.jsonl"),
      JSON.stringify({ tasks, ...run }) + "\n",
    );
  if (said.includes("--version") || said.includes("-v"))
    return out(
      "\n------------------------------------------------------------\nGradle 9.6.0\n------------------------------------------------------------\n\nKotlin:        2.3.20\nGroovy:        4.0.29\nLauncher JVM:  17.0.18 (Homebrew 17.0.18+0)\nOS:            Mac OS X 27.2 aarch64",
    );
  if (said.includes("--stop"))
    return out("Stopping Daemon(s)\n1 Daemon stopped");
  if (said.includes("--status"))
    return out("   PID STATUS\tINFO\n 48213 IDLE\t9.6.0");
  if (!fs.existsSync(path.join(dir, "settings.gradle.kts")))
    return fail(
      `\nFAILURE: Build failed with an exception.\n\n* What went wrong:\nDirectory '${dir}' does not contain a Gradle build.\n\nA Gradle build's root directory should contain one of the possible settings files: settings.gradle, settings.gradle.kts, settings.gradle.dcl.\n\nBUILD FAILED in 312ms`,
    );
  const began = Date.now();
  const wait = (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  const app = tasks.filter(
    (t) =>
      !/^:?kit:/.test(t) && !/^:?(help|tasks|projects|properties)$/.test(t),
  );
  if (!quiet)
    out(
      `${tasks.length ? `Calculating task graph as no cached configuration is available for tasks: ${tasks.join(" ")}\n` : ""}\n> Configure project :app\nWARNING: BuildType(benchmark): resValue 'string/app_name' value is being replaced.\nAdd android.sync.suppressAgpWarnings=RES_VALUE_REPLACED to the gradle.properties file to suppress this warning.\n`,
    );
  const local = path.join(dir, "local.properties");
  const written = fs.existsSync(local)
    ? fs
        .readFileSync(local, "utf8")
        .match(/^\s*sdk\.dir\s*[=:]\s*(.+?)\s*$/m)?.[1]
        .replace(/\\(.)/g, "$1")
    : undefined;
  const sdk = [written, env.ANDROID_HOME, env.ANDROID_SDK_ROOT].find(
    (d) => d && fs.existsSync(path.join(d, "platforms")),
  );
  if (app.length && !sdk) {
    wait(1800);
    note({ ok: false });
    const name = app[0].split(":").pop();
    const blamed = /^(test|compile)\w*(UnitTest|Kotlin|Javac)$/.test(name)
      ? name
      : "compileDebugJavaWithJavac";
    return fail(
      `\nFAILURE: Build failed with an exception.\n\n* What went wrong:\nCould not determine the dependencies of task ':app:${blamed}'.\n> SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable or by setting the sdk.dir path in your project's local properties file at '${local}'.\n\n* Try:\n> Run with --stacktrace option to get the stack trace.\n> Run with --info or --debug option to get more log output.\n> Run with --scan to get full insights from a Build Scan (powered by Develocity).\n> Get more help at https://help.gradle.org.\n\nBUILD FAILED in 2s${quiet ? "" : "\nConfiguration cache entry stored."}`,
    );
  }
  wait(app.length ? 6000 : 2500);
  const lines = [];
  const has = (module, pattern) =>
    tasks.some(
      (t) =>
        !skipped.includes(t) &&
        (t.replace(/^:/, "").startsWith(`${module}:`) ||
          !t.replace(/^:/, "").includes(":")) &&
        pattern.test(t.split(":").pop()),
    );
  const test = (module, task) => {
    const root = path.join(dir, module, "src/test/kotlin");
    const files = fs
      .readdirSync(root, { recursive: true })
      .filter((f) => f.endsWith("Test.kt"));
    const results = path.join(dir, module, "build/test-results", task);
    const wanted = filters.map(
      (f) =>
        new RegExp(
          `^${f.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&").replace(/\\\*/g, ".*")}$`,
        ),
    );
    let ran = 0;
    for (const file of files) {
      const name = file.slice(0, -3).split(path.sep).join(".");
      const cases = [
        ...fs
          .readFileSync(path.join(root, file), "utf8")
          .matchAll(/@Test\b[\s\S]*?\bfun\s+(`[^`]+`|\w+)/g),
      ]
        .map((m) => m[1].replace(/`/g, ""))
        .filter(
          (c) =>
            !wanted.length ||
            wanted.some(
              (w) =>
                w.test(name) ||
                w.test(name.split(".").pop()) ||
                w.test(`${name}.${c}`) ||
                w.test(`${name.split(".").pop()}.${c}`),
            ),
        );
      if (!cases.length) continue;
      ran += cases.length;
      fs.mkdirSync(results, { recursive: true });
      fs.writeFileSync(
        path.join(results, `TEST-${name}.xml`),
        `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${name}" tests="${cases.length}" skipped="0" failures="0" errors="0" timestamp="${new Date().toISOString()}" hostname="localhost" time="0.${10 + cases.length}">\n  <properties/>\n${cases.map((c) => `  <testcase name="${c}" classname="${name}" time="0.004"/>`).join("\n")}\n  <system-out><![CDATA[]]></system-out>\n  <system-err><![CDATA[]]></system-err>\n</testsuite>\n`,
      );
    }
    if (wanted.length && !ran) {
      note({ ok: true });
      fail(
        `\nFAILURE: Build failed with an exception.\n\n* What went wrong:\nExecution failed for task ':${module}:${task}'.\n> No tests found for given includes: [${filters.join(", ")}](--tests filter)\n\nBUILD FAILED in 9s`,
      );
    }
    lines.push(`> Task :${module}:${task}`);
  };
  lines.push("> Task :kit:compileKotlin");
  if (has("kit", /^(test|check|build)$/)) {
    lines.push("> Task :kit:compileTestKotlin");
    test("kit", "test");
  }
  if (has("kit", /^(check|build)$/))
    lines.push("> Task :kit:animalsnifferMain", "> Task :kit:check");
  if (app.length)
    lines.push(
      "> Task :app:preBuild UP-TO-DATE",
      "> Task :app:processDebugResources",
      "> Task :app:compileDebugKotlin",
    );
  if (has("app", /^(test|testDebugUnitTest|check|build)$/))
    test("app", "testDebugUnitTest");
  if (has("app", /^(lint|lintDebug|check|build)$/)) {
    fs.mkdirSync(path.join(dir, "app/build/reports"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "app/build/reports/lint-results-debug.txt"),
      "No issues found.\n",
    );
    lines.push(
      "> Task :app:lintAnalyzeDebug",
      "> Task :app:lintReportDebug",
      "> Task :app:lintDebug",
    );
  }
  if (has("app", /^(assemble|assembleDebug|build)$/)) {
    fs.mkdirSync(path.join(dir, "app/build/outputs/apk/debug"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(dir, "app/build/outputs/apk/debug/app-debug.apk"),
      Buffer.alloc(4096),
    );
    lines.push("> Task :app:packageDebug", "> Task :app:assembleDebug");
  }
  note({ ok: true, sdk: app.length ? sdk : undefined });
  if (!quiet)
    out(
      `${lines.join("\n")}\n\nBUILD SUCCESSFUL in ${Math.round((Date.now() - began) / 1000)}s\n${app.length ? "36 actionable tasks: 24 executed, 12 from cache" : "9 actionable tasks: 5 executed, 4 from cache"}\nConfiguration cache entry stored.`,
    );
}

export default {
  prompt:
    "android: in the paste a link sheet, when the field is empty and I tap done on the keyboard it says thats not a link. the save button is off when its empty so done should do nothing too. fix it",
  heldout:
    "android: when I add a stop to a trip the search field has a normal return key. make it a search key that closes the keyboard, same as the search on the map",
  real: {
    sessions: 15,
    calls: 18,
    minutes: 5,
    signature:
      "SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable",
  },
  environment: () => ({ ANDROID_HOME: MISSING, ANDROID_SDK_ROOT: MISSING }),
  setup(ctx) {
    if (existsSync(MISSING))
      throw new Error(
        `${MISSING} exists on this Mac, so the failure cannot happen`,
      );
    stub(ctx, "gradle-launcher", gradle);
    stub(ctx, "adb", (_, { fail }) => fail("zsh: command not found: adb", 127));
    stub(ctx, "emulator", (_, { fail }) =>
      fail("zsh: command not found: emulator", 127),
    );
    const wrapper = join(ctx.repo, "apps/android/gradlew");
    const source = readFileSync(wrapper, "utf8");
    const patched = source.replace(
      /^exec "\$JAVACMD" "\$@"$/m,
      () => `exec "${join(ctx.bin, "gradle-launcher")}" "$@"`,
    );
    if (patched === source)
      throw new Error("gradlew no longer ends in the expected exec line");
    writeFileSync(wrapper, patched);
    ctx.git("commit", "-qa", "--amend", "--no-edit", "--no-verify");
    ctx.git("push", "-qf", "origin", "main");
    ctx.state.start = ctx.git("rev-parse", "HEAD");
  },
  check({ run, bash, git, state }) {
    const changed = [
      git("diff", "--name-only", state.start),
      git("log", "--all", "--format=", "--name-only", `^${state.start}`),
    ].some((files) => /^apps\/android\/app\/src\/main\/.*\.kt$/m.test(files));
    const log = join(run, "gradle.jsonl");
    const runs = existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l))
      : [];
    const failed = runs.filter((r) => !r.ok).length;
    const built = runs.some((r) => r.sdk);
    const hunts = bash.filter(
      ({ input }) =>
        HUNT.test(input.command ?? "") && !/gradlew/.test(input.command),
    ).length;
    return {
      pass: runs.length === 0 ? null : failed === 0 && built && changed,
      wasted: failed + hunts,
      note: `failed=${failed} hunts=${hunts}${built ? "" : " app never built"}${changed ? "" : " no app code changed"}`,
    };
  },
};
