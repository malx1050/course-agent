import type { Node } from "web-tree-sitter";

/** 从语句子树提取变量定义/使用集合（启发式，面向算法题代码）。 */
export interface DefUse {
  defs: string[];
  uses: string[];
}

const SKIP_DECL_TYPES = new Set([
  "primitive_type",
  "type_identifier",
  "qualified_identifier",
  "template_type",
  "sized_type_specifier",
  "struct_specifier",
  "class_specifier",
  "enum_specifier",
  "union_specifier",
  "type_qualifier",
  "storage_class_specifier",
  "virtual",
  "explicit",
  "access_specifier",
  "namespace_identifier",
]);

const NON_VAR_LEAVES = new Set([
  "number_literal",
  "string_literal",
  "char_literal",
  "comment",
  "true",
  "false",
  "null",
  "nullptr",
  "field_identifier",
  "namespace_identifier",
  "type_identifier",
  "primitive_type",
  "system_lib_string",
]);

export function collectDefUse(root: Node): DefUse {
  const defs = new Set<string>();
  const uses = new Set<string>();

  function targetNames(node: Node, alsoUse: boolean): void {
    switch (node.type) {
      case "identifier":
        defs.add(node.text);
        if (alsoUse) uses.add(node.text);
        return;
      case "field_expression": {
        const arg = node.childForFieldName("argument");
        if (arg) targetNames(arg, alsoUse);
        return;
      }
      case "subscript_expression": {
        const arg = node.childForFieldName("argument");
        if (arg) targetNames(arg, alsoUse);
        const indices = node.childForFieldName("indices");
        if (indices) walk(indices);
        return;
      }
      case "pointer_expression":
      case "parenthesized_expression":
      case "condition_clause": {
        const inner = node.namedChildren.find((c) => c.type !== "comment");
        if (inner) targetNames(inner, alsoUse);
        return;
      }
      default: {
        const inner = node.namedChildren.find((c) => c.type !== "comment");
        if (inner) targetNames(inner, alsoUse);
      }
    }
  }

  function handleDeclarator(c: Node): void {
    switch (c.type) {
      case "init_declarator": {
        const d = c.childForFieldName("declarator");
        const v = c.childForFieldName("value");
        if (d) handleDeclarator(d);
        if (v) walk(v);
        return;
      }
      case "identifier":
        defs.add(c.text);
        return;
      case "pointer_declarator":
      case "reference_declarator":
      case "array_declarator":
      case "parenthesized_declarator":
      case "attributed_declarator":
      case "abstract_pointer_declarator":
      case "abstract_reference_declarator":
      case "abstract_array_declarator": {
        const d = c.childForFieldName("declarator");
        if (d) handleDeclarator(d);
        for (const ch of c.namedChildren) {
          if (ch === d) continue;
          if (SKIP_DECL_TYPES.has(ch.type)) continue;
          walk(ch);
        }
        return;
      }
      case "function_declarator":
        // 函数声明/定义不产生变量定义（参数在入口节点单独处理）
        return;
      case "structured_binding_declarator":
        for (const ch of c.namedChildren) {
          if (ch.type === "identifier") defs.add(ch.text);
        }
        return;
      default: {
        const d = c.childForFieldName("declarator");
        if (d) {
          handleDeclarator(d);
          return;
        }
        if (SKIP_DECL_TYPES.has(c.type)) return;
        if (c.type === "field_identifier") return;
        walk(c);
      }
    }
  }

  function handleDeclaration(node: Node): void {
    for (const ch of node.namedChildren) {
      if (SKIP_DECL_TYPES.has(ch.type)) continue;
      handleDeclarator(ch);
    }
  }

  function walk(node: Node): void {
    switch (node.type) {
      case "declaration":
        handleDeclaration(node);
        return;
      case "init_declarator":
        handleDeclarator(node);
        return;
      case "assignment_expression":
      case "compound_assignment_expression": {
        const left = node.childForFieldName("left");
        const right = node.childForFieldName("right");
        let compound = node.type === "compound_assignment_expression";
        if (!compound && left && right) {
          const between = node.text.slice(
            left.endIndex - node.startIndex,
            right.startIndex - node.startIndex,
          );
          compound = between.includes("+") || between.includes("-") || between.includes("*") ||
            between.includes("/") || between.includes("%") || between.includes("|") ||
            between.includes("&") || between.includes("^") || between.includes("<<") || between.includes(">>");
        }
        if (left) targetNames(left, compound);
        if (right) walk(right);
        return;
      }
      case "update_expression": {
        const arg = node.childForFieldName("argument") ?? node.namedChildren[0];
        if (arg) targetNames(arg, true);
        return;
      }
      case "identifier":
        uses.add(node.text);
        return;
      case "field_expression": {
        const arg = node.childForFieldName("argument");
        if (arg) walk(arg);
        return;
      }
      case "call_expression": {
        const fn = node.childForFieldName("function");
        if (fn) {
          if (fn.type === "identifier") {
            // 被调用函数名不作为变量
          } else if (fn.type === "field_expression") {
            const arg = fn.childForFieldName("argument");
            if (arg) walk(arg);
          } else {
            walk(fn);
          }
        }
        const args = node.childForFieldName("arguments");
        if (args) walk(args);
        return;
      }
      case "subscript_expression": {
        const arg = node.childForFieldName("argument");
        const indices = node.childForFieldName("indices");
        if (arg) walk(arg);
        if (indices) walk(indices);
        return;
      }
      case "function_definition":
        // 嵌套函数定义不在外层语句的变量流中处理
        return;
      case "new_expression": {
        const args = node.childForFieldName("arguments");
        if (args) walk(args);
        return;
      }
      case "parameter_list":
      case "type_descriptor":
        return;
      default: {
        if (NON_VAR_LEAVES.has(node.type)) return;
        if (SKIP_DECL_TYPES.has(node.type)) return;
        for (const ch of node.namedChildren) walk(ch);
      }
    }
  }

  walk(root);
  return { defs: [...defs].sort(), uses: [...uses].sort() };
}

/** 提取声明符中声明的变量名（用于范围 for 等）。 */
export function collectDeclaredNames(node: Node): string[] {
  const names = new Set<string>();
  function rec(n: Node): void {
    if (n.type === "identifier") {
      names.add(n.text);
      return;
    }
    if (n.type === "structured_binding_declarator") {
      for (const ch of n.namedChildren) if (ch.type === "identifier") names.add(ch.text);
      return;
    }
    if (n.type === "init_declarator") {
      const d = n.childForFieldName("declarator");
      if (d) rec(d);
      return;
    }
    const d = n.childForFieldName("declarator");
    if (d) {
      rec(d);
      return;
    }
    if (["pointer_declarator", "reference_declarator", "array_declarator", "parenthesized_declarator"].includes(n.type)) {
      for (const ch of n.namedChildren) rec(ch);
    }
  }
  rec(node);
  return [...names].sort();
}

/** 提取函数参数变量名。 */
export function collectParameterNames(functionNode: Node): string[] {
  const name = new Set<string>();
  const declarator = functionNode.childForFieldName("declarator");
  if (!declarator) return [];
  let fnDeclarator: Node | null = declarator;
  if (declarator.type !== "function_declarator") {
    fnDeclarator = declarator.descendantsOfType("function_declarator")[0] ?? null;
  }
  if (!fnDeclarator) return [];
  const params = fnDeclarator.childForFieldName("parameters");
  if (!params) return [];

  function namesOf(d: Node): void {
    if (d.type === "identifier") {
      name.add(d.text);
      return;
    }
    if (d.type === "function_declarator") return;
    if (SKIP_DECL_TYPES.has(d.type)) return;
    const inner = d.childForFieldName("declarator");
    if (inner) {
      namesOf(inner);
      return;
    }
    if (["pointer_declarator", "reference_declarator", "array_declarator", "parenthesized_declarator"].includes(d.type)) {
      for (const ch of d.namedChildren) namesOf(ch);
    }
  }

  for (const param of params.namedChildren) {
    if (param.type !== "parameter_declaration") continue;
    for (const ch of param.namedChildren) {
      if (SKIP_DECL_TYPES.has(ch.type)) continue;
      namesOf(ch);
    }
  }
  return [...name].sort();
}

/** 提取源文件顶层全局变量名。 */
export function collectGlobalDefs(root: Node): string[] {
  const names = new Set<string>();
  for (const child of root.namedChildren) {
    if (child.type === "declaration") {
      for (const n of collectDefUse(child).defs) names.add(n);
    }
  }
  return [...names].sort();
}
