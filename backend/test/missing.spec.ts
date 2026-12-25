import { analyzeSource } from "../src/engine/analyzer";
import { normalizeAnalysis } from "../src/engine/match";
import {
  categorize,
  chooseBestMissing,
  isNoiseNode,
  mainSequence,
  type SeqNode,
} from "../src/engine/missing";

const BASE = `#include <bits/stdc++.h>
using namespace std;
int main() {
    int n, b;
    int a[1010];
    cin >> n >> b;
    for (int i = 1; i <= n; i++) cin >> a[i];
    int ans = 0;
    for (int i = 1; i <= n; i++) {
        if (b >= a[i]) {
            ans++;
            b -= a[i];
        }
    }
    cout << ans << ' ' << b << endl;
    return 0;
}
`;

async function sequence(code: string): Promise<SeqNode[]> {
  const analysis = await analyzeSource(code);
  return mainSequence(normalizeAnalysis(analysis));
}

describe("missing-statement alignment", () => {
  it("删除计数器自增 → 高相似对齐并指出变量更新缺失", async () => {
    const ref = await sequence(BASE);
    const student = await sequence(BASE.replace(/\n\s*ans\+\+;/, ""));
    const best = chooseBestMissing(student, [ref]);
    expect(best).not.toBeNull();
    expect(best!.similarity).toBeGreaterThan(0.9);
    const missing = best!.missing.filter((m) => !isNoiseNode(m.node));
    expect(missing).toHaveLength(1);
    expect(categorize(missing[0].node)).toBe("变量更新/赋值");
    expect(missing[0].anchorLine).toBeGreaterThan(0);
  });

  it("删除输出语句 → 识别为输出缺失；删除输入 → 识别为输入缺失", async () => {
    const ref = await sequence(BASE);
    const noPrint = await sequence(BASE.replace(/\n\s*cout << ans << ' ' << b << endl;/, ""));
    const noRead = await sequence(BASE.replace("cin >> a[i];", ";"));
    const bestPrint = chooseBestMissing(noPrint, [ref]);
    const bestRead = chooseBestMissing(noRead, [ref]);
    expect(bestPrint!.missing.map((m) => categorize(m.node))).toContain("输出");
    expect(bestRead!.missing.map((m) => categorize(m.node))).toContain("输入读取");
  });

  it("声明/同步/return 0 噪声不报告；不同写法相似度低", async () => {
    const decl: SeqNode = { key: "statement|int v#;", kind: "statement", label: "int v1;", shape: "int v#;", startLine: 1, endLine: 1 };
    expect(isNoiseNode(decl)).toBe(true);
    const ref = await sequence(BASE);
    const unrelated = await sequence("int main(){ int n; cin>>n; cout<<n; return 0; }");
    const best = chooseBestMissing(unrelated, [ref]);
    expect(best!.similarity).toBeLessThan(0.8);
  });
});
