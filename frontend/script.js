const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector("#primary-nav");
const currentYear = document.querySelector("#current-year");
const pageTabs = Array.from(document.querySelectorAll('[role="tab"][aria-controls]'));
const pagePanels = Array.from(document.querySelectorAll("[data-page-panel]"));
const pageIds = new Set(pagePanels.map((panel) => panel.dataset.pagePanel));

if (currentYear) {
  currentYear.textContent = new Date().getFullYear();
}

function closeNavigation() {
  if (!menuToggle || !primaryNav) {
    return;
  }

  const wasExpanded = menuToggle.getAttribute("aria-expanded") === "true";
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open navigation");
  primaryNav.classList.remove("is-open");

  if (wasExpanded) {
    menuToggle.focus();
  }
}

function activatePage(pageId, scrollToTop = true) {
  if (!pageIds.has(pageId)) {
    return false;
  }

  pagePanels.forEach((panel) => {
    panel.hidden = panel.dataset.pagePanel !== pageId;
  });

  pageTabs.forEach((tab) => {
    const selected = tab.getAttribute("href") === `#${pageId}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });

  closeNavigation();

  if (scrollToTop) {
    window.scrollTo(0, 0);
  }

  return true;
}

const initialPage = window.location.hash.slice(1);
if (activatePage(initialPage, false)) {
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
} else {
  activatePage("home", false);
}

document.querySelectorAll('a[href^="#"]').forEach((link) => {
  link.addEventListener("click", (event) => {
    const pageId = link.getAttribute("href").slice(1);
    if (pageIds.has(pageId)) {
      event.preventDefault();
      activatePage(pageId);
    }
  });
});

pageTabs.forEach((tab) => {
  tab.addEventListener("keydown", (event) => {
    const currentIndex = pageTabs.indexOf(tab);
    let nextIndex = currentIndex;

    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % pageTabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + pageTabs.length) % pageTabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = pageTabs.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const nextTab = pageTabs[nextIndex];
    nextTab.focus();
    activatePage(nextTab.getAttribute("href").slice(1));
  });
});

if (menuToggle && primaryNav) {
  menuToggle.addEventListener("click", () => {
    const expanded = menuToggle.getAttribute("aria-expanded") === "true";
    menuToggle.setAttribute("aria-expanded", String(!expanded));
    menuToggle.setAttribute("aria-label", expanded ? "Open navigation" : "Close navigation");
    primaryNav.classList.toggle("is-open", !expanded);
  });

  primaryNav.addEventListener("click", (event) => {
    if (event.target.closest('a[role="tab"]')) {
      closeNavigation();
    }
  });
}
