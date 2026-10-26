import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/auth/password";

const prisma = new PrismaClient();

async function main() {
  // ---- 创建 1 个教师 + 2 个学生 ----
  const teacher = await prisma.user.upsert({
    where: { username: "teacher01" },
    update: { passwordHash: hashPassword("Teacher@123") },
    create: { role: "teacher", name: "李老师", username: "teacher01", passwordHash: hashPassword("Teacher@123") },
  });
  const studentA = await prisma.user.upsert({
    where: { username: "studentA" },
    update: { passwordHash: hashPassword("Student@123") },
    create: { role: "student", name: "张三", username: "studentA", passwordHash: hashPassword("Student@123") },
  });
  const studentB = await prisma.user.upsert({
    where: { username: "studentB" },
    update: { passwordHash: hashPassword("Student@123") },
    create: { role: "student", name: "李四", username: "studentB", passwordHash: hashPassword("Student@123") },
  });

  // ---- 创建 1 个题集 ----
  const qs = await prisma.questionSet.upsert({
    where: { id: "seed-set-network-intro" },
    update: {},
    create: {
      id: "seed-set-network-intro",
      title: "计算机网络实验一 —— 基础原理考查",
    },
  });

  // ---- 添加 3 道示例题目 ----
  const questions = [
    {
      order: 1,
      body: "请描述 TCP 三次握手的过程，并说明每次握手的核心目的。",
      referenceAnswer:
        "三次握手过程：\n1) 客户端发送 SYN=1, seq=x —— 请求建立连接；\n2) 服务端回复 SYN=1, ACK=1, seq=y, ack=x+1 —— 确认收到并同意建立；\n3) 客户端发送 ACK=1, seq=x+1, ack=y+1 —— 确认收到服务端确认。\n目的：双方确认各自收发通道正常，协商初始序列号。",
      scoringPoints:
        "- 正确列出三次握手的三个报文：+4 分\n- 说明 SYN/ACK 标志位意义：+2 分\n- 说明 seq/ack 序列号含义：+2 分\n- 能说出双方确认通道可用这一核心目的：+2 分",
      type: "short_answer" as const,
      maxScore: 10,
    },
    {
      order: 2,
      body: "子网掩码 255.255.255.0 对应的 CIDR 表示是什么？它能容纳多少台主机？",
      referenceAnswer:
        "CIDR 表示为 /24（前 24 位为网络位）。主机位为 32-24=8 位，可容纳 2^8-2=254 台主机（减去网络地址和广播地址）。",
      scoringPoints:
        "- CIDR /24：+3 分\n- 主机位位数 = 8：+2 分\n- 2^8 - 2 = 254：+4 分\n- 能说明减 2 的原因（网络+广播）：+1 分",
      type: "short_answer" as const,
      maxScore: 10,
    },
    {
      order: 3,
      body: "下面这条命令的作用是什么？ip route add 192.168.2.0/24 via 10.0.0.1",
      referenceAnswer:
        "这条命令在路由表中添加一条静态路由：目的网段 192.168.2.0/24 的数据包，下一跳（网关）是 10.0.0.1。",
      scoringPoints:
        "- 能识别出是 ip route add（添加路由）：+3 分\n- 能说出目标网段 192.168.2.0/24：+2 分\n- 能说明 via 表示下一跳/网关：+4 分\n- 能完整通顺地解释整条命令：+1 分",
      type: "command_analysis" as const,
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
