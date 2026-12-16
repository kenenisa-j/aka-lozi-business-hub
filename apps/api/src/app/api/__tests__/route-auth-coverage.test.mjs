import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const apiDirectory = fileURLToPath(new URL("..", import.meta.url));
const versionedApiDirectory = path.join(apiDirectory, "v1");

async function findRouteFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map((entry) => findRouteFiles(path.join(directory, entry.name))),
  );
  return [
    ...entries
      .filter((entry) => entry.isFile() && entry.name === "route.ts")
      .map((entry) => path.join(directory, entry.name)),
    ...nested.flat(),
  ];
}

test("every versioned API handler authenticates the bearer token", async () => {
  const routeFiles = await findRouteFiles(versionedApiDirectory);
  assert.ok(routeFiles.length > 0);

  for (const routeFile of routeFiles) {
    const source = await readFile(routeFile, "utf8");
    const handlers = [
      ...source.matchAll(
        /export async function (GET|POST|PUT|PATCH|DELETE)\s*\(/g,
      ),
    ];
    assert.ok(handlers.length > 0, `${routeFile} exports no HTTP handlers`);

    handlers.forEach((handler, index) => {
      const end = handlers[index + 1]?.index ?? source.length;
      const handlerSource = source.slice(handler.index, end);
      assert.match(
        handlerSource,
        /requireAuthenticatedActor\(request\)/,
        `${routeFile} ${handler[1]} does not authenticate the request`,
      );
    });
  }
});
