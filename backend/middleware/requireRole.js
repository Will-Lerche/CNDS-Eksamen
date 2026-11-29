// Formål: middleware, der tjekker brugerens rolle på serveren (autorisation).
// Rollen kommer fra req.user.role, som requireAuth har hentet fra databasen
// via sessionen – aldrig fra noget klienten selv har sendt med i requesten.

const { AppError } = require('../errors');

// Kræver, at den indloggede bruger har præcis den angivne rolle ('guest' eller 'staff').
function requireRole(allowedRole) {
  return function checkRole(req, res, next) {
    if (!req.user) {
      return next(new AppError(401, 'Du er ikke logget ind'));
    }
    if (req.user.role !== allowedRole) {
      return next(new AppError(403, 'Du har ikke adgang til denne handling'));
    }
    return next();
  };
}

module.exports = requireRole;
