import { BadRequestException, ConflictException } from "@nestjs/common";
import { SessionService } from "../src/sessions/session.service";

describe("SessionService answer-state and schedule gates", () => {
  const session = {
    id: "session-1",
    questionSetId: "set-1",
    currentIndex: 0,
    status: "in_progress",
    startedAt: new Date("2026-10-27T10:00:00.000Z"),
  };
  const set = {
    id: "set-1",
    status: "published",
    openAt: null,
    closeAt: null,
  };

  let prisma: any;
  let service: SessionService;

  beforeEach(() => {
    prisma = {
      session: {
        findUnique: jest.fn().mockResolvedValue(session),
        update: jest.fn().mockResolvedValue({ ...session, currentIndex: 1 }),
      },
      questionSet: { findUnique: jest.fn().mockResolvedValue(set) },
      question: { findMany: jest.fn().mockResolvedValue([{ id: "question-1" }, { id: "question-2" }]) },
      answer: { findFirst: jest.fn().mockResolvedValue({ isComplete: true }) },
    };
    service = new SessionService(prisma);
  });

  it("blocks moving to the next question while the latest AI follow-up is incomplete", async () => {
    prisma.answer.findFirst.mockResolvedValue({ isComplete: false });

    await expect(service.advance("session-1")).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.session.update).not.toHaveBeenCalled();
  });

  it("allows moving forward after the latest answer is complete", async () => {
    const result = await service.advance("session-1");

    expect(result.currentIndex).toBe(1);
    expect(prisma.session.update).toHaveBeenCalledWith({
      where: { id: "session-1" },
      data: { currentIndex: 1 },
    });
  });

  it("blocks unpublished question sets", async () => {
    prisma.questionSet.findUnique.mockResolvedValue({ ...set, status: "draft" });

    await expect(service.advance("session-1")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("blocks before the opening time", async () => {
    prisma.questionSet.findUnique.mockResolvedValue({
      ...set,
      openAt: new Date(Date.now() + 60_000),
    });

    await expect(service.advance("session-1")).rejects.toBeInstanceOf(BadRequestException);
  });

  it("blocks a session that was not started before its deadline", async () => {
    prisma.session.findUnique.mockResolvedValue({ ...session, startedAt: null });
    prisma.questionSet.findUnique.mockResolvedValue({
      ...set,
      closeAt: new Date(Date.now() - 60_000),
    });

    await expect(service.advance("session-1")).rejects.toBeInstanceOf(ConflictException);
  });

  it("permits an already-started session to finish after its deadline", async () => {
    prisma.session.findUnique.mockResolvedValue({
      ...session,
      startedAt: new Date(Date.now() - 120_000),
    });
    prisma.questionSet.findUnique.mockResolvedValue({
      ...set,
      closeAt: new Date(Date.now() - 60_000),
    });

    await expect(service.advance("session-1")).resolves.toMatchObject({ currentIndex: 1 });
  });
});
