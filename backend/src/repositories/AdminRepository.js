import prisma from '../config/prismaClient.js';

class AdminRepository {
  async findByEmail(email) {
    return await prisma.admin.findUnique({ where: { email } });
  }

  async findById(id) {
    return await prisma.admin.findUnique({ where: { id } });
  }

  async create(data) {
    return await prisma.admin.create({ data });
  }

  async updateById(id, data) {
    return await prisma.admin.update({ where: { id }, data });
  }
}

export default new AdminRepository();