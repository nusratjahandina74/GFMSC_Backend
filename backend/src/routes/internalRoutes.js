import express from "express";
import mongoose from "mongoose";

// ---------------------------------------------------------------------------
// Internal, server-to-server API namespace (/api/internal).
//
// Mirrors the internal API exposed by the GBSKS / PHCTP / PHCP backends so the
// GBSKS Core Super Admin dashboard can pull LIVE school counts (students,
// teachers, guardians, branches/schools and fee collections) without a user
// session. The ONLY gate is the shared X-Internal-Secret header.
// Never expose INTERNAL_API_SECRET to any frontend.
// ---------------------------------------------------------------------------

const router = express.Router();

router.use((req, res, next) => {
  const expected = process.env.INTERNAL_API_SECRET || "";
  // When a shared secret IS configured, enforce it. When it is NOT configured,
  // expose a public READ-ONLY count summary so the GBSKS Core dashboard can
  // still surface real school counts on local / dev deployments that have not
  // set INTERNAL_API_SECRET everywhere yet.
  if (expected) {
    const provided = String(req.headers["x-internal-secret"] || "");
    if (provided !== expected) {
      return res.status(401).json({ success: false, message: "Unauthorized internal request." });
    }
  }
  return next();
});

const db = () => mongoose.connection.db;

const count = async (name, filter = {}) => {
  try {
    return await db().collection(name).countDocuments(filter);
  } catch {
    return 0;
  }
};

const sumAmount = async (name, filter = {}) => {
  try {
    const [row] = await db()
      .collection(name)
      .aggregate([{ $match: filter }, { $group: { _id: null, total: { $sum: "$amount" } } }])
      .toArray();
    return row?.total || 0;
  } catch {
    return 0;
  }
};

router.get("/health", (_req, res) =>
  res.status(200).json({ success: true, domain: "school", uptime: process.uptime() }),
);

router.get("/stats", async (_req, res) => {
  const [students, teachers, guardians, schools, users, notices, feeCollected] = await Promise.all([
    count("students"),
    count("teachers"),
    count("guardians"),
    count("schools"),
    count("users"),
    count("notices"),
    sumAmount("feepayments", { status: "SUCCESS" }),
  ]);

  return res.status(200).json({
    success: true,
    domain: "school",
    label: "GFMSC School",
    stats: {
      admins: users,
      students,
      teachers,
      guardians,
      schools,
      // Alias the Super Admin dashboard reads for the "School Branches" figure.
      branches: schools,
      notices,
      revenue: feeCollected,
      // `feeCollection` is the canonical key the Super Admin dashboard reads;
      // `feeCollected` is kept as an alias for older callers.
      feeCollection: feeCollected,
      feeCollected,
      trainees: 0,
      patients: 0,
    },
    generatedAt: new Date().toISOString(),
  });
});

router.get("/notices", async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 5, 20);
  let items = [];
  try {
    items = await db()
      .collection("notices")
      .find({}, { projection: { title: 1, message: 1, createdAt: 1, audience: 1 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  } catch {
    items = [];
  }
  return res.status(200).json({ success: true, domain: "school", items });
});

export default router;
