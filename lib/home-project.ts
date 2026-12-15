import { homedir } from "node:os";
import { basename } from "node:path";
import { isHomeRoot } from "./redaction";

// Some harnesses retained only the basename. Resolve it server-side so the
// account name never needs to be shipped to a client as a redaction rule.
const localName = basename(homedir());
export function homeProject(project: string) {
  return (localName && project === localName) || isHomeRoot(project) ? "User" : project;
}

// Selecting the home label must not also match every /Users/... path.
export function matchesProject(label: string, filter: string) {
  return filter === "User" ? label === filter : label.toLowerCase().includes(filter.toLowerCase());
}
