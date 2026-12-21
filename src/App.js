import { createRouter } from "./router/index.js?v=192";
import { createBottomNav } from "./components/BottomNav.js?v=191";
import { createChatHeads } from "./components/ChatHeads.js?v=9";
import { HomeView } from "./views/HomeView.js?v=190";
import { MovieView, TvView } from "./views/MovieView.js?v=185";
import { LoginView } from "./views/LoginView.js";
import { PrivacyView } from "./views/PrivacyView.js?v=141";
import { ResetPasswordView } from "./views/ResetPasswordView.js";
import { WatchlistView } from "./views/WatchlistView.js";
import { ShortsView } from "./views/ShortsView.js";
import { CommunityView } from "./views/CommunityView.js?v=205";
import { DiscoverView } from "./views/DiscoverView.js";
import { MeView } from "./views/MeView.js?v=187";
import { EditProfileView } from "./views/EditProfileView.js?v=176";
import { FriendsView } from "./views/FriendsView.js?v=189";
import { WatchPartyView } from "./views/WatchPartyView.js?v=158";
import { RecentView } from "./views/RecentView.js";
import { RecommendView } from "./views/categories/RecommendView.js?v=190";
import { FilipinoView } from "./views/categories/FilipinoView.js?v=169";
import { MoviesView } from "./views/categories/MoviesView.js?v=152";
import { TvShowView } from "./views/categories/TvShowView.js?v=152";
import { AnimeView } from "./views/categories/AnimeView.js?v=152";
import { KdramaView } from "./views/categories/KdramaView.js?v=152";
import { VivamaxView } from "./views/categories/VivamaxView.js?v=152";
import { VivaOneView } from "./views/categories/VivaOneView.js?v=186";
import { BrandView } from "./views/BrandView.js";

export function createApp(root) {
  const shell = document.createElement("div");
  shell.className = "app-shell";
  shell.innerHTML = `
    <main id="view"></main>
  `;
  root.appendChild(shell);

  const bottomNav = createBottomNav();
  const chatHeads = createChatHeads();
  shell.append(bottomNav.el, chatHeads.el, chatHeads.dismissEl);

  const router = createRouter(shell.querySelector("#view"));
  router.add("/", HomeView);
  router.add("/login", LoginView);
  router.add("/privacy", PrivacyView);
  router.add("/reset-password", ResetPasswordView);
  router.add("/recommend", RecommendView);
  router.add("/brand/:kind/:id", BrandView);
  router.add("/filipino", FilipinoView);
  router.add("/vivamax", VivamaxView);
  router.add("/viva-one", VivaOneView);
  router.add("/movies", MoviesView);
  router.add("/tv-show", TvShowView);
  router.add("/anime", AnimeView);
  router.add("/kdrama", KdramaView);
  router.add("/shorts", ShortsView);
  router.add("/community", CommunityView);
  router.add("/rankings", () => {
    location.hash = "#/community";
    return { unmount() {} };
  });
  router.add("/discover", DiscoverView);
  router.add("/me", MeView);
  router.add("/me/edit", EditProfileView);
  router.add("/friends", FriendsView);
  router.add("/watch-party/:id", WatchPartyView);
  router.add("/recent", RecentView);
  router.add("/watchlist", WatchlistView);
  router.add("/movie/:id", MovieView);
  router.add("/tv/:id", TvView);

  return {
    mount() {
      router.start();
      bottomNav.sync();
    },
  };
}
