const mongoose = require('mongoose');
const { SystemRoles } = require('librechat-data-provider');

/**
 * Admins share their saved memories: every admin can see, change and delete the
 * memories of every other admin. Everyone else only has their own.
 */
const isAdmin = (user) => user.role === SystemRoles.ADMIN;

async function getAdminUserIds() {
  const User = mongoose.models.User;
  const admins = await User.find({ role: SystemRoles.ADMIN }, { _id: 1 }).lean();
  return admins.map((a) => a._id);
}

/** Whose memories this user may see: all admins for an admin, otherwise only their own. */
async function getMemoryReadIds(user) {
  return isAdmin(user) ? getAdminUserIds() : user.id;
}

/**
 * Whose memory is being changed. Returns the owner when both the owner and the person
 * asking are admins; otherwise the person asking, so nobody can reach another user's memory.
 */
async function getMemoryOwnerId({ userId, id }) {
  if (!mongoose.isValidObjectId(id)) {
    return userId;
  }
  const adminIds = (await getAdminUserIds()).map(String);
  if (!adminIds.includes(String(userId))) {
    return userId;
  }
  const memory = await mongoose.models.MemoryEntry.findById(id, { userId: 1 }).lean();
  const ownerId = memory && String(memory.userId);
  return adminIds.includes(ownerId) ? ownerId : userId;
}

module.exports = { isAdmin, getAdminUserIds, getMemoryReadIds, getMemoryOwnerId };
