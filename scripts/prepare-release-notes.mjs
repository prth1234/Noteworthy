import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const trailerFormat = "%(trailers:key=Release-note,key=Release-note-main,key=Release-note-aer,unfold=true,separator=%x0a)";
const editionNames = { main: "Noteworthy", aer: "Aer" };

export function collectEntries(commits) {
  const entries = [];
  const seen = new Set();
  for (const { subject, trailers } of commits) {
    const notes = trailers.split("\n").flatMap((line) => {
      const match = /^Release-note(?:-(main|aer))?:\s+(.+)$/i.exec(line);
      return match ? [{ edition: match[1]?.toLowerCase() ?? "both", text: match[2] }] : [];
    });
    if (!notes.length) {
      const unversionedSubject = subject.replace(/^V\d+\.\d+:\s*/i, "");
      const match = /^(feat|fix)(?:\(([^)]+)\))?!?:\s+(.+)$/i.exec(unversionedSubject);
      if (match) {
        const scope = match[2]?.toLowerCase();
        if (!["ci", "build", "deps", "test", "tests", "docs", "release"].includes(scope)) {
          notes.push({ edition: scope === "main" || scope === "aer" ? scope : "both", text: match[3] });
        }
      } else {
        const cleaned = unversionedSubject.trim();
        const isInternal =
          !cleaned ||
          /^(chore|ci|build|deps|test|tests|docs|release|merge|bump|wip|revert)\b/i.test(cleaned) ||
          /^(fix|fixes|update|updates|changes|misc|cleanup|refactor|style|minor|temp|test)$/i.test(cleaned) ||
          /^[v\d.\s-]+$/i.test(cleaned) ||
          /^look and feel$/i.test(cleaned);
        if (!isInternal) {
          notes.push({ edition: "both", text: cleaned });
        }
      }
    }
    for (const { edition, text } of notes) {
      const [heading, ...description] = text.trim().split(" — ");
      const title = heading?.trim();
      if (!title) continue;
      const detail = description.join(" — ").trim();
      const key = JSON.stringify([edition, title.toLowerCase(), detail.toLowerCase()]);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({ edition, title, ...(detail ? { detail } : {}) });
    }
  }
  return entries;
}

export function releaseMarkdown({ version, entries }) {
  const escape = (value) => value.replace(/[\\<>&\x60*_\[\]~|!]/g, "\\$&");
  const bullets = entries.map(({ edition, title, detail }) => {
    const prefix = editionNames[edition] ? `**${editionNames[edition]}** · ` : "";
    return `- ${prefix}${escape(title)}${detail ? ` — ${escape(detail)}` : ""}`;
  });
  return [`## Release Notes · ${version}`, "", ...(bullets.length ? bullets : ["Maintenance release."])].join("\n");
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trimEnd();
}

function readPrevious(path) {
  if (!path) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) ?? {};
  } catch (error) {
    if (error.code !== "ENOENT") console.warn("Could not read the previous release manifest");
    return {};
  }
}

function prepare(version, previousPath, pushBefore) {
  if (!/^\d+\.\d+\.\d+$/.test(version ?? "")) throw new Error("Expected a numeric release version");
  const commit = git("rev-parse", "HEAD");
  const previous = readPrevious(previousPath);
  const previousCommit = previous.commit ?? /\(([a-f0-9]{40})\)$/i.exec(previous.notes ?? "")?.[1];
  if (previousCommit === commit && previous.release_notes?.version === version && Array.isArray(previous.release_notes.entries)) {
    return { version, commit, entries: previous.release_notes.entries };
  }

  let base;
  for (const candidate of [previousCommit, pushBefore]) {
    if (!/^[a-f0-9]{40}$/i.test(candidate ?? "")) continue;
    try {
      git("merge-base", "--is-ancestor", candidate, commit);
      base = candidate;
      break;
    } catch { /* A release on a different branch cannot bound this history. */ }
  }
  if (!base) {
    try {
      base = git("describe", "--tags", "--match", "v[0-9]*", "--abbrev=0", "HEAD^");
    } catch {
      try { base = git("rev-parse", "--verify", "HEAD^"); } catch { /* First commit. */ }
    }
  }

  const range = base ? `${base}..${commit}` : commit;
  const fields = git("log", "-z", `--format=%s%x00${trailerFormat}`, range).split("\0");
  const commits = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    commits.push({ subject: fields[i], trailers: fields[i + 1] });
  }
  return { version, commit, entries: collectEntries(commits) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const release = prepare(...process.argv.slice(2));
  if (process.env.GITHUB_OUTPUT) {
    const end = randomUUID();
    appendFileSync(process.env.GITHUB_OUTPUT,
      `version=${release.version}\nmetadata=${JSON.stringify(release)}\nbody<<${end}\n${releaseMarkdown(release)}\n${end}\n`);
  } else {
    process.stdout.write(JSON.stringify(release) + "\n");
  }
}
