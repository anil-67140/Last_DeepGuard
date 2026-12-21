const router = require("express").Router();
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
