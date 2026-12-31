import { expect, test } from "bun:test";
import { startLocation } from "../lib/pickPath";

test("the dialog opens at the current path with ~ expanded", () => {
  expect(startLocation("~/models", "/home/a")).toBe("/home/a/models");
  expect(startLocation("~\\models", "C:\\Users\\a\\")).toBe("C:\\Users\\a\\models");
  expect(startLocation(" /data/models ", "/home/a")).toBe("/data/models");
});

test("no location is given for an empty value or a bare name", () => {
  expect(startLocation("", "/home/a")).toBeUndefined();
  expect(startLocation("llama-server", "/home/a")).toBeUndefined();
  expect(startLocation("~backup", "/home/a")).toBeUndefined();
});
