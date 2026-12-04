export const PLACE_BANNER_DISMISSED_KEY = "shelvr_place_banner_dismissed";

export const PLACE_BANNER_SCRIPT = `(function(){var d=document.documentElement;function s(){try{if(localStorage.getItem("shelvr_place_banner_dismissed")==="1")d.setAttribute("data-place-banner","dismissed");else d.removeAttribute("data-place-banner")}catch(e){}}s();addEventListener("storage",function(e){if(e.key===null||e.key==="shelvr_place_banner_dismissed")s()})})()`;

export function dismissPlaceBanner() {
  try {
    window.localStorage.setItem(PLACE_BANNER_DISMISSED_KEY, "1");
  } catch {}
  document.documentElement.setAttribute("data-place-banner", "dismissed");
}
