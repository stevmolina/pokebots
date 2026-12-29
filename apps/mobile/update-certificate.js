const { X509Certificate } = require("node:crypto");

// The certificate that the upstream project signs its updates with. A binary with this certificate
// would accept the code of the upstream project, so no Pokebots update can go to it.
const UPSTREAM_SHA256 =
  "E1:BC:9A:82:AE:98:3A:3C:F4:C1:77:89:FD:D2:FC:51:A3:01:BC:B2:52:45:2C:5F:2A:80:DC:BF:CA:2D:01:21";

/** @param {string} pem */
function isUpstreamUpdateCertificate(pem) {
  return new X509Certificate(pem).fingerprint256 === UPSTREAM_SHA256;
}

module.exports = { isUpstreamUpdateCertificate };
