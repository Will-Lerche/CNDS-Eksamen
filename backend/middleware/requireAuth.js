// Formål: middleware, der kræver en gyldig, aktiv session.
// Læser sessionscookien (__Host-guest eller __Host-staff), verificerer JWT'ens
// HMAC-signatur og udløb, og slår derefter session-id'et op i PostgreSQL.
// Opslaget i databasen sikrer, at en tilbagekaldt session (efter logout) ikke
// kan genbruges, selvom en angriber har en kopi af tokenet (playback attack).

const { readSessionCookie } = require('../cookies');
const { verifySessionToken, findActiveSession } = require('../services/sessions');
const { AppError } = require('../errors');

// Returnerer middleware for enten 'guest' eller 'staff'.
// Gæst bruger kun __Host-guest, og personale bruger kun __Host-staff.
function requireAuth(expectedRole = 'guest') {
  return async function checkAuth(req, res, next) {
    try {
      const token = readSessionCookie(req, expectedRole);
      const tokenData = verifySessionToken(token);

      if (tokenData.role !== expectedRole) {
        throw new AppError(403, 'Ingen adgang');
      }

      // Slå sessionen op i databasen, så vi også fanger tilbagekaldte sessioner
      // og henter brugerens aktuelle rolle direkte fra users-tabellen.
      const activeSession = await findActiveSession(tokenData.sessionId);
      if (!activeSession || activeSession.userId !== tokenData.userId) {
        throw new AppError(401, 'Din session er ugyldig eller udløbet. Log ind igen');
      }

      // Svar med persondata og cookies må aldrig caches i Nginx eller browseren.
      res.set('Cache-Control', 'no-store');

      req.user = {
        id: activeSession.userId,
        role: activeSession.role,
        sessionId: tokenData.sessionId,
      };
      next();
    } catch (err) {
      next(err);
    }
  };
}

module.exports = requireAuth;
