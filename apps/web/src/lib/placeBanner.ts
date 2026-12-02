export const PLACE_BANNER_DISMISSED_KEY = "shelvr_place_banner_dismissed";

export const PLACE_BANNER_SCRIPT = `(function(){try{if(localStorage.getItem(${JSON.stringify(PLACE_BANNER_DISMISSED_KEY)})==="1")document.documentElement.setAttribute("data-place-banner","dismissed")}catch(e){}})()`;
