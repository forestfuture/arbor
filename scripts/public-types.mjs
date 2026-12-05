// Finds the types a published signature names that no entry exports, so an app can't name them (#455).
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getJSDocTags, SyntaxKind as Kind } from "typescript/unstable/ast";
import { API } from "typescript/unstable/sync";

/** Where a type reference names a signature's part: a parameter, a return type, a property. */
const signatureKinds = new Set([
  Kind.Parameter,
  Kind.PropertySignature,
  Kind.PropertyDeclaration,
  Kind.MethodSignature,
  Kind.MethodDeclaration,
  Kind.FunctionDeclaration,
  Kind.GetAccessor,
  Kind.SetAccessor,
  Kind.CallSignature,
  Kind.ConstructSignature,
  Kind.FunctionType,
  Kind.ConstructorType,
  Kind.IndexSignature,
  Kind.VariableDeclaration,
  Kind.HeritageClause,
]);

/** Type-level machinery, whose names an app never writes. */
const machinery = new Set([
  Kind.ConditionalType,
  Kind.MappedType,
  Kind.IndexedAccessType,
  Kind.TypeQuery,
  Kind.InferType,
  Kind.TemplateLiteralType,
  Kind.TypeParameter,
]);

const typeDeclarations = new Set([
  Kind.InterfaceDeclaration,
  Kind.TypeAliasDeclaration,
  Kind.ClassDeclaration,
  Kind.EnumDeclaration,
]);

/**
 * The types declared in dir's `.d.mts` files that a parameter, return type or property names
 * but no entry exports. Each entry is a file name without `.d.mts`, such as `index`.
 * @param {string} dir
 * @param {readonly string[]} entries
 */
export function unexportedTypes(dir, entries) {
  const names = readdirSync(dir).filter((name) => name.endsWith(".d.mts"));
  const files = withSourceFiles(dir, names, (sourceFile) => readDeclarations(sourceFile));
  const exported = exportedTypes(files, entries);
  return usedTypes(files)
    .filter(({ key }) => !exported.has(key))
    .map(({ file, type, usedBy }) => ({
      type: ownName(type),
      usedBy: [...usedBy].map(ownName),
      file,
    }));
}

/** A name without the suffix the bundler adds when two chunks' types share it: `Init$1`. */
function ownName(name) {
  return name.replace(/\$\d+$/, "");
}

/** Parses each named file in dir with TypeScript, mapping each to what read returns. */
function withSourceFiles(dir, names, read) {
  const project = mkdtempSync(join(tmpdir(), "public-types-"));
  const config = join(project, "tsconfig.json");
  const paths = names.map((name) => join(dir, name));
  writeFileSync(
    config,
    JSON.stringify({ compilerOptions: { noEmit: true, types: [] }, files: paths }),
  );
  const api = new API({ cwd: project });
  try {
    const program = api.updateSnapshot({ openProject: config }).getProjects()[0].program;
    return new Map(names.map((name, i) => [name, read(program.getSourceFile(paths[i]))]));
  } finally {
    api.close();
    rmSync(project, { recursive: true, force: true });
  }
}

/** A file's own types, less those tagged `@unnamed`, its imports and exports by local name, and its signatures' references. */
function readDeclarations(sourceFile) {
  const file = { declared: new Set(), imports: new Map(), exports: new Map(), references: [] };
  for (const statement of sourceFile.statements) {
    if (typeDeclarations.has(statement.kind) && !isUnnamed(statement)) {
      file.declared.add(statement.name.text);
    }
    readImports(statement, file.imports);
    readExports(statement, file.exports);
    const namedBy = declaredName(statement);
    walk(statement, false, (name) => file.references.push({ name, namedBy }));
  }
  return file;
}

/** Whether a declaration's doc comment tags it `@unnamed`: meant to stay unexported. */
function isUnnamed(declaration) {
  return getJSDocTags(declaration).some(({ tagName }) => tagName.text === "unnamed");
}

/** Records each named import from a sibling file: local name → { file, name }. */
function readImports(statement, imports) {
  if (statement.kind !== Kind.ImportDeclaration) return;
  const from = statement.moduleSpecifier.text;
  const elements = statement.importClause?.namedBindings?.elements ?? [];
  if (!from.startsWith("./")) return;
  for (const element of elements) {
    const file = from.slice(2).replace(/\.mjs$/, ".d.mts");
    imports.set(element.name.text, { file, name: (element.propertyName ?? element.name).text });
  }
}

/** Records each export: exported name → local name. */
function readExports(statement, exports) {
  if (statement.kind === Kind.ExportDeclaration && !statement.moduleSpecifier) {
    for (const element of statement.exportClause?.elements ?? []) {
      exports.set(element.name.text, (element.propertyName ?? element.name).text);
    }
  }
  const exportsItself = statement.modifiers?.some(({ kind }) => kind === Kind.ExportKeyword);
  const name = declaredName(statement);
  if (exportsItself && name) exports.set(name, name);
}

/** The name a top-level statement declares, if any. */
function declaredName(statement) {
  if (statement.kind === Kind.VariableStatement) {
    return statement.declarationList.declarations[0]?.name.text;
  }
  return statement.name?.text;
}

/** Calls found with each name a signature's part refers to, below node. */
function walk(node, inSignature, found) {
  if (machinery.has(node.kind) || isKeyof(node)) return;
  const reference = node.kind === Kind.TypeReference ? node.typeName : node.expression;
  const isReference =
    node.kind === Kind.TypeReference || node.kind === Kind.ExpressionWithTypeArguments;
  if (inSignature && isReference && reference?.kind === Kind.Identifier) found(reference.text);
  const below = inSignature || signatureKinds.has(node.kind);
  node.forEachChild((child) => {
    walk(child, below, found);
  });
}

/** Whether node is `keyof T`, machinery, unlike `readonly T[]`, which names its type. */
function isKeyof(node) {
  return node.kind === Kind.TypeOperator && node.operator === Kind.KeyOfKeyword;
}

/** Where a file's local name was declared: `file#name`, following imports through chunks. */
function origin(files, file, local) {
  const imported = files.get(file)?.imports.get(local);
  if (!imported) return `${file}#${local}`;
  const exported = files.get(imported.file)?.exports.get(imported.name) ?? imported.name;
  return origin(files, imported.file, exported);
}

/** Every type the entries export, as `file#name` where it is declared. */
function exportedTypes(files, entries) {
  const exported = new Set();
  for (const entry of entries) {
    const file = `${entry}.d.mts`;
    for (const local of files.get(file)?.exports.values() ?? [])
      exported.add(origin(files, file, local));
  }
  return exported;
}

/** Each declared type a signature names: its key (`file#name`), file, name, and the declarations naming it. */
function usedTypes(files) {
  const used = new Map();
  for (const [file, { references }] of files) {
    for (const { name, namedBy } of references) {
      const key = origin(files, file, name);
      const [at, type] = key.split("#");
      if (!files.get(at)?.declared.has(type)) continue;
      if (!used.has(key)) used.set(key, { key, file: at, type, usedBy: new Set() });
      used.get(key).usedBy.add(namedBy);
    }
  }
  return [...used.values()];
}
