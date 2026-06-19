import { createRouter, createWebHistory } from 'vue-router'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('../views/HomeView.vue'),
    },
    {
      path: '/notify',
      name: 'notify',
      component: () => import('../views/NotifyConfigView.vue'),
    },
  ],
})

export default router
