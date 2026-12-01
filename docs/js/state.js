// Estado global simples da sessão.
export const state = {
  user: null,
  meta: { categories: [], brands: [], stores: [], siteUrl: '', cities: [] },
  location: { city: '', state: '' },
  isRole(role) {
    const rank = { user: 1, curator: 2, admin: 3 };
    return !!this.user && (rank[this.user.role] || 0) >= rank[role];
  }
};
