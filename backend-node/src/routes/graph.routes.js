const router = require("express").Router();
const { guardJobParam } = require("../services/jobScope");
router.param("jobId", guardJobParam); // any :jobId outside the caller's organization → 404
const {
  authenticate,
  requirePermission,
} = require("../middleware/auth.middleware");
const {
  getTransactionGraph,
  getJobNetworks,
  getAccountProfile,
} = require("../controllers/graph.controller");

const canView = requirePermission("results:view");
router.get("/transaction/:transactionId", authenticate, canView, getTransactionGraph);
router.get("/job/:jobId/networks", authenticate, canView, getJobNetworks);
router.get("/account/:account", authenticate, canView, getAccountProfile);

module.exports = router;
