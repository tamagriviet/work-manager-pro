import type { Task, User } from '../types';

export function getCompanyColorSeed(user: User | undefined, company: string): string {
  const seeds = user?.companyColorSeeds;
  return seeds && Object.hasOwn(seeds, company) ? seeds[company] : company;
}

export function renameCompany(user: User, tasks: Task[], oldName: string, newName: string) {
  if (!newName || oldName === newName || !user.companies?.includes(oldName) || user.companies.includes(newName)) {
    return;
  }

  const colorSeed = getCompanyColorSeed(user, oldName);
  const companyColorSeeds = { ...user.companyColorSeeds, [newName]: colorSeed };
  delete companyColorSeeds[oldName];

  return {
    user: {
      ...user,
      companies: user.companies.map(company => company === oldName ? newName : company),
      companyColorSeeds
    },
    tasks: tasks.map(task => task.userId === user.id && task.company === oldName
      ? { ...task, company: newName, companyColorSeed: task.companyColorSeed ?? colorSeed }
      : task)
  };
}
