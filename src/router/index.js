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
    {
      path: '/scheduled-task/edit/:id?',
      name: 'scheduledTaskEdit',
      component: () => import('../views/ScheduledTaskEditView.vue'),
    },
  ],
})

export default router
