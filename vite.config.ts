import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {VitePWA} from 'vite-plugin-pwa';
export default defineConfig({plugins:[react(),VitePWA({
  registerType:'prompt',
  injectRegister:false,
  workbox:{clientsClaim:true,globPatterns:['**/*.{js,css,html,png,woff2}']},
  manifest:{
    name:'Timee',
    short_name:'Timee',
    description:'Simple time tracking',
    theme_color:'#262626',
    background_color:'#262626',
    display:'standalone',
    start_url:'/',
    icons:[
      {src:'/icon-192.png',sizes:'192x192',type:'image/png'},
      {src:'/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any maskable'}
    ]
  }
})]});
