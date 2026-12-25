import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password";

const prisma = new PrismaClient();

const rubric = (items: Array<{ title: string; maxScore: number }>) => JSON.stringify(
  items.map((item, index) => ({ id: `criterion-${index + 1}`, ...item })),
);
const options = (items: Array<{ id: string; text: string; isCorrect: boolean }>) => JSON.stringify(items);

async function main() {
  const openAt = new Date(Date.now() - 60 * 60 * 1000);
  const closeAt = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
  // ---- 创建 1 个教师 + 2 个学生 ----
  const teacher = await prisma.user.upsert({
    where: { username: "teacher01" },
    update: { passwordHash: hashPassword("Teacher@123"), isActive: true },
    create: { role: "teacher", name: "李老师", username: "teacher01", passwordHash: hashPassword("Teacher@123") },
  });
  const studentA = await prisma.user.upsert({
    where: { username: "studentA" },
    update: { passwordHash: hashPassword("Student@123"), isActive: true, createdById: teacher.id },
    create: { role: "student", name: "张三", username: "studentA", createdById: teacher.id, passwordHash: hashPassword("Student@123") },
  });
  const studentB = await prisma.user.upsert({
    where: { username: "studentB" },
    update: { passwordHash: hashPassword("Student@123"), isActive: true, createdById: teacher.id },
    create: { role: "student", name: "李四", username: "studentB", createdById: teacher.id, passwordHash: hashPassword("Student@123") },
  });

  // ---- 创建 1 个题集 ----
  const qs = await prisma.questionSet.upsert({
    where: { id: "seed-set-network-intro" },
    update: {
      description: "基础网络概念和命令理解练习",
      status: "published",
      openAt,
      closeAt,
    },
    create: {
      id: "seed-set-network-intro",
      title: "计算机网络实验一 —— 基础原理考查",
      description: "基础网络概念和命令理解练习",
      status: "published",
      openAt,
      closeAt,
    },
  });

  // ---- 添加覆盖全部题型的示例题目 ----
  const questions = [
    {
      order: 1,
      body: "请描述 TCP 三次握手的过程，并说明每次握手的核心目的。",
      referenceAnswer:
        "三次握手过程：\n1) 客户端发送 SYN=1, seq=x —— 请求建立连接；\n2) 服务端回复 SYN=1, ACK=1, seq=y, ack=x+1 —— 确认收到并同意建立；\n3) 客户端发送 ACK=1, seq=x+1, ack=y+1 —— 确认收到服务端确认。\n目的：双方确认各自收发通道正常，协商初始序列号。",
      scoringPoints: rubric([
        { title: "完整且顺序正确地列出三次握手报文", maxScore: 4 },
        { title: "解释 SYN 与 ACK 标志的作用", maxScore: 2 },
        { title: "解释 seq 与 ack 序列号含义", maxScore: 2 },
        { title: "说明握手用于确认双方收发能力并同步序列号", maxScore: 2 },
      ]),
      options: "[]",
      type: "short_answer" as const,
      maxScore: 10,
    },
    {
      order: 2,
      body: "子网掩码 255.255.255.0 对应的 CIDR 表示是什么？它能容纳多少台主机？",
      referenceAnswer:
        "CIDR 表示为 /24（前 24 位为网络位）。主机位为 32-24=8 位，可容纳 2^8-2=254 台主机（减去网络地址和广播地址）。",
      scoringPoints: rubric([
        { title: "CIDR 表示为 /24", maxScore: 3 },
        { title: "指出主机位为 8 位", maxScore: 2 },
        { title: "计算可用主机数为 254", maxScore: 3 },
        { title: "说明排除网络地址和广播地址", maxScore: 2 },
      ]),
      options: "[]",
      type: "short_answer" as const,
      maxScore: 10,
    },
    {
      order: 3,
      body: "下面这条命令的作用是什么？ip route add 192.168.2.0/24 via 10.0.0.1",
      referenceAnswer:
        "这条命令在路由表中添加一条静态路由：目的网段 192.168.2.0/24 的数据包，下一跳（网关）是 10.0.0.1。",
      scoringPoints: rubric([
        { title: "识别命令用于添加静态路由", maxScore: 2 },
        { title: "指出目标网段为 192.168.2.0/24", maxScore: 2 },
        { title: "解释 via 指定下一跳网关", maxScore: 3 },
        { title: "说明匹配流量将转发到指定下一跳", maxScore: 3 },
      ]),
      options: "[]",
      type: "command_analysis" as const,
      maxScore: 10,
    },
    {
      order: 4,
      body: "IPv4 子网掩码 255.255.255.0 对应哪个 CIDR 前缀？",
      referenceAnswer: "B",
      scoringPoints: rubric([{ title: "选出 /24 前缀", maxScore: 10 }]),
      options: options([
        { id: "a", text: "/16", isCorrect: false },
        { id: "b", text: "/24", isCorrect: true },
        { id: "c", text: "/25", isCorrect: false },
        { id: "d", text: "/32", isCorrect: false },
      ]),
      type: "single_choice" as const,
      maxScore: 10,
    },
    {
      order: 5,
      body: "以下哪些地址属于 RFC1918 私有 IPv4 地址？",
      referenceAnswer: "A,C",
      scoringPoints: rubric([{ title: "完整选出所有私有地址且不包含公网地址", maxScore: 10 }]),
      options: options([
        { id: "a", text: "10.2.3.4", isCorrect: true },
        { id: "b", text: "8.8.8.8", isCorrect: false },
        { id: "c", text: "192.168.1.10", isCorrect: true },
        { id: "d", text: "1.1.1.1", isCorrect: false },
      ]),
      type: "multiple_choice" as const,
      maxScore: 10,
    },
    {
      order: 6,
      body: "判断：IPv4 地址 192.168.2.1/24 所在子网的广播地址是 192.168.2.255。",
      referenceAnswer: "true",
      scoringPoints: rubric([{ title: "判断广播地址为 192.168.2.255", maxScore: 10 }]),
      options: options([
        { id: "true", text: "正确", isCorrect: true },
        { id: "false", text: "错误", isCorrect: false },
      ]),
      type: "true_false" as const,
      maxScore: 10,
    },
    {
      order: 7,
      body: "补全命令：将 192.168.2.0/24 的流量经由网关 10.0.0.1 转发：ip route add 192.168.2.0/24 ____ 10.0.0.1",
      referenceAnswer: "via",
      scoringPoints: rubric([{ title: "填写关键字 via 指定下一跳", maxScore: 10 }]),
      options: "[]",
      type: "fill_blank" as const,
      maxScore: 10,
    },
    {
      order: 8,
      body: "分析下面的 Python 函数：它如何判断 IPv4 地址是否属于指定子网？为什么需要按位与？\n\n```python\ndef in_subnet(ip, network, mask):\n    return (ip & mask) == (network & mask)\n```",
      referenceAnswer: "将 IP 地址和掩码转换为整数后按位与，得到网络地址；将结果与目标网络地址比较，相同则属于该子网。",
      scoringPoints: rubric([
        { title: "说明先将 IPv4 地址与掩码转换为数值", maxScore: 2 },
        { title: "说明按位与可清除主机位并取得网络地址", maxScore: 4 },
        { title: "将计算结果与目标网络地址比较", maxScore: 2 },
        { title: "根据比较结果判断是否属于该子网", maxScore: 2 },
      ]),
      options: "[]",
      type: "code_analysis" as const,
      maxScore: 10,
    },
  ];

  for (const q of questions) {
    await prisma.question.upsert({
      where: {
        questionSetId_order: { questionSetId: qs.id, order: q.order },
      },
      update: q,
      create: { ...q, questionSetId: qs.id },
    });
  }

  console.log("✅ Seed completed:");
  console.log(`  Teacher: ${teacher.name} (${teacher.username})`);
  console.log(`  Student A: ${studentA.name} (${studentA.username})`);
  console.log(`  Student B: ${studentB.name} (${studentB.username})`);
  console.log(`  QuestionSet: ${qs.title}`);
  console.log(`  Questions: ${questions.length}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
