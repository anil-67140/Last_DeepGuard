const router = require("express").Router();
const { guardJobParam } = require("../services/jobScope");
router.param("jobId", guardJobParam); // any :jobId outside the caller's organization → 404
const {
  authenticate,
  requirePermission,
} = require("../middleware/auth.middleware");
const {
  generateReport,
  verifyReport,
} = require("../controllers/report.controller");

// FR-17: report generation is Auditor/Admin, or the superadmin for the organization they opened; verification stays open to all roles.
router.get(
  "/generate/:jobId",
  authenticate,
  requirePermission("report:generate"),
  generateReport,
);
router.get(
  "/verify/:jobId",
  authenticate,
  requirePermission("report:verify"),
  verifyReport,
); // FR-11 — integrity check

module.exports = router;
