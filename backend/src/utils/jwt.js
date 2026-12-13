const jwt = require('jsonwebtoken');

function signUserToken(user, extra = {}) {
  return jwt.sign(
    { id: user.id, email: user.email, role: user.role, fullName: user.fullName, ...extra },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
}

module.exports = { signUserToken };
