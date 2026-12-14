import React, { useEffect, useState, useMemo, useRef } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  createNews, deleteNews, fetchNews, fetchNewsById, fetchNewsCalendar, fetchNewsTags,
  fetchNewsVkStatus, repostNewsToVk, updateNews,
} from "../api";
import { useAuth } from "../AuthContext";
import NewsCarousel from "../components/NewsCarousel";
import { GuideBanner } from "../components/Hint";
import SpaceBackground from "../components/SpaceBackground";

const CALENDAR_START = { year: 2025, month: 5 }; // June 2025 (0-based month)
const NEWS_PAGE_SIZE = 8;

const MONTH_NAMES_RU = [
  "Январь","Февраль","Март","Апрель","Май","Июнь",
  "Июль","Август","Сентябрь","Октябрь","Ноябрь","Декабрь",
];
const DOW_SHORT = ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"];

function isoDay(iso) {
  if (!iso) return null;
  return iso.slice(0, 10); // "YYYY-MM-DD"
}

const longDate = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
});

function formatDateLong(iso) {
  const day = isoDay(iso);
  return day ? longDate.format(new Date(day + "T00:00:00Z")) : "";
}

/* ─── Calendar ──────────────────────────────────────────────────────────── */
function NewsCalendar({ version, selectedDate, onSelectDate }) {
  const navigate = useNavigate();
  const today = new Date();
  const maxYear  = today.getFullYear();
  const maxMonth = today.getMonth();

  // index current month view
  const [viewYear,  setViewYear]  = useState(maxYear);
  const [viewMonth, setViewMonth] = useState(maxMonth);
  const [calendar, setCalendar] = useState(null);
  const [calendarError, setCalendarError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const month = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}-01`;
  const news = calendar?.month === month ? calendar.items : [];

  useEffect(() => {
    const controller = new AbortController();
    setCalendarError(false);
    fetchNewsCalendar(month, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setCalendar({ month, items });
      })
      .catch(() => {
        if (!controller.signal.aborted) setCalendarError(true);
      });
    return () => controller.abort();
  }, [month, version, attempt]);

  // Build a map: "YYYY-MM-DD" → { thumb, count, firstId }
  const dayMap = useMemo(() => {
    const m = {};
    for (const item of news) {
      const day = isoDay(item.created_at);
      if (!day) continue;
      if (!m[day]) {
        m[day] = {
          thumb:   item.images?.[0] ?? null,
          count:   1,
          firstId: item.id,
        };
      } else {
        m[day].count += 1;
      }
    }
    return m;
  }, [news]);

  // navigation limits
  const canPrev = viewYear > CALENDAR_START.year ||
    (viewYear === CALENDAR_START.year && viewMonth > CALENDAR_START.month);
  const canNext = viewYear < maxYear || (viewYear === maxYear && viewMonth < maxMonth);

  const goPrev = () => {
    if (viewMonth === 0) { setViewYear(y => y - 1); setViewMonth(11); }
    else setViewMonth(m => m - 1);
  };
  const goNext = () => {
    if (viewMonth === 11) { setViewYear(y => y + 1); setViewMonth(0); }
    else setViewMonth(m => m + 1);
  };

  // grid: first weekday of month (Mon=0)
  const firstDay = new Date(viewYear, viewMonth, 1).getDay(); // 0=Sun
  const offset   = (firstDay + 6) % 7; // shift to Mon=0
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();

  // list of news for currently-selected date (for tooltip popup)
  const [popup, setPopup] = useState(null); // dayKey string or null
  const popupRef = useRef(null);

  useEffect(() => {
    if (!popup) return;
    const h = (e) => { if (popupRef.current && !popupRef.current.contains(e.target)) setPopup(null); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [popup]);

  const newsForDay = (dayKey) => news.filter(n => isoDay(n.created_at) === dayKey);

  const handleDayClick = (dayKey) => {
    const entry = dayMap[dayKey];
    if (!entry) return;
    // Если за день одна новость — сразу открываем её (как на et.spbstu.ru).
    // Несколько новостей — показываем компактный поп-ап с миниатюрами для
    // выбора. Дополнительно проставляем дату в фильтре ленты.
    onSelectDate(dayKey);
    if (entry.count === 1 && entry.firstId) {
      setPopup(null);
      navigate(`/news/${entry.firstId}`);
      return;
    }
    setPopup(popup === dayKey ? null : dayKey);
  };

  return (
    <div className="news-calendar">
      {/* Header nav */}
      <div className="nc-nav">
        <button className="nc-nav-btn" onClick={goPrev} disabled={!canPrev}>‹</button>
        <span className="nc-month-label">
          {MONTH_NAMES_RU[viewMonth]} {viewYear}
        </span>
        <button className="nc-nav-btn" onClick={goNext} disabled={!canNext}>›</button>
      </div>

      {calendarError && (
        <button className="btn btn-sm" onClick={() => setAttempt((value) => value + 1)}>
          Повторить загрузку календаря
        </button>
      )}

      {/* DOW header */}
      <div className="nc-dow-row">
        {DOW_SHORT.map(d => <span key={d} className="nc-dow">{d}</span>)}
      </div>

      {/* Day grid */}
      <div className="nc-grid">
        {/* empty leading cells */}
        {Array.from({ length: offset }, (_, i) => (
          <span key={`e${i}`} className="nc-cell nc-cell--empty" />
        ))}

        {Array.from({ length: daysInMonth }, (_, i) => {
          const day    = i + 1;
          const dayKey = `${viewYear}-${String(viewMonth+1).padStart(2,"0")}-${String(day).padStart(2,"0")}`;
          const entry  = dayMap[dayKey];
          const hasNews = !!entry;
          const thumb  = entry?.thumb;
          const isToday = day === today.getDate() && viewMonth === today.getMonth() && viewYear === today.getFullYear();
          const isSelected = selectedDate === dayKey;

          return (
            <button
              key={dayKey}
              className={`nc-cell${hasNews ? " nc-cell--has-news" : ""}${isToday ? " nc-cell--today" : ""}${isSelected ? " nc-cell--selected" : ""}`}
              onClick={() => handleDayClick(dayKey)}
              title={hasNews ? `${entry.count} новость(ей) — нажмите, чтобы открыть` : undefined}
              disabled={!hasNews}
            >
              {thumb && (
                <span
                  className="nc-thumb"
                  style={{ backgroundImage: `url(${thumb})` }}
                />
              )}
              <span className="nc-day-num">{day}</span>
              {hasNews && entry.count > 1 && (
                <span className="nc-cell-count">{entry.count}</span>
              )}
              {hasNews && entry.count === 1 && <span className="nc-dot" />}

              {/* Popup mini-list */}
              {popup === dayKey && (
                <div className="nc-popup" ref={popupRef} onClick={e => e.stopPropagation()}>
                  <div className="nc-popup-date">{formatDateLong(dayKey + "T00:00:00Z")}</div>
                  {newsForDay(dayKey).map(n => (
                    <Link key={n.id} to={`/news/${n.id}`} className="nc-popup-item" onClick={() => setPopup(null)}>
                      {n.images?.[0] && (
                        <img src={n.images[0]} alt="" className="nc-popup-thumb" />
                      )}
                      <span className="nc-popup-title">{n.title}</span>
                    </Link>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {selectedDate && (
        <button className="nc-clear-btn" onClick={() => { onSelectDate(null); setPopup(null); }}>
          × Снять фильтр по дате
        </button>
      )}
    </div>
  );
}

/* ─── Single Feed Card ───────────────────────────────────────────────────── */
function NewsFeedCard({ item, isEditor, onDelete, onEdit, onRepostVk, showVk }) {
  const hasImages = item.images?.length > 0;
  const [expanded, setExpanded] = useState(false);
  const [fullText, setFullText] = useState(null);
  const [textError, setTextError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState("");
  const copyFallback = useRef(null);
  const tags = item.tags || [];
  const newsPath = `/news/${encodeURIComponent(item.id)}`;
  const newsUrl = new URL(newsPath, window.location.origin).href;

  useEffect(() => {
    if (copyStatus === "manual") {
      copyFallback.current?.focus();
      copyFallback.current?.select();
    }
    if (copyStatus === "copied") {
      const timeout = setTimeout(() => setCopyStatus(""), 3000);
      return () => clearTimeout(timeout);
    }
  }, [copyStatus]);

  const copyNewsLink = async () => {
    const clipboard = navigator.clipboard;
    try {
      if (clipboard?.write && typeof ClipboardItem !== "undefined") {
        const link = document.createElement("a");
        link.href = newsUrl;
        link.textContent = item.title;
        await clipboard.write([new ClipboardItem({
          "text/plain": new Blob([newsUrl], { type: "text/plain" }),
          "text/html": new Blob([link.outerHTML], { type: "text/html" }),
        })]);
        setCopyStatus("copied");
        return;
      }
    } catch {
      // Some browsers only allow plain text on the clipboard.
    }
    try {
      await clipboard.writeText(newsUrl);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  };

  useEffect(() => {
    if (!expanded || fullText !== null) return;
    const controller = new AbortController();
    setTextError(false);
    fetchNewsById(item.id, controller.signal)
      .then((article) => {
        if (!controller.signal.aborted) setFullText(article.content || article.description || "");
      })
      .catch(() => {
        if (!controller.signal.aborted) setTextError(true);
      });
    return () => controller.abort();
  }, [expanded, fullText, item.id, attempt]);

  return (
    <article className={`nf-card news-card-reveal${expanded ? " nf-card--expanded" : ""}`}>
      <div className="nf-card-inner">
        {/* Image strip (left on wide, top on narrow) */}
        {hasImages && (
          <div className="nf-card-media">
            <NewsCarousel images={item.images} compact />
          </div>
        )}

        {/* Text body */}
        <div className="nf-card-body">
          <div className="nf-card-meta">
            <span className="nf-date">{formatDateLong(item.created_at)}</span>
            <span className="nf-views" title={`${item.views ?? 0} просмотров`}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>
              </svg>
              {item.views ?? 0}
            </span>
            {isEditor && (
              <>
                <button
                  className="nf-edit-btn"
                  onClick={() => onEdit(item)}
                  title="Редактировать новость"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>
                  </svg>
                </button>
                <button
                  className="nf-delete-btn"
                  onClick={() => onDelete(item.id)}
                  title="Удалить новость"
                >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/>
                  <path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/>
                </svg>
              </button>
              </>
            )}
          </div>

          <h2 className="nf-title">{item.title}</h2>
          {tags.length > 0 && (
            <div className="nf-tags">
              {tags.map((t) => (
                <span key={t} className="news-tag news-tag--sm">{t}</span>
              ))}
            </div>
          )}
          <p className="nf-desc">{item.description}</p>
          {expanded && (
            <div className="nf-full-content">
              {textError ? (
                <button className="btn btn-sm" onClick={() => setAttempt((value) => value + 1)}>
                  Повторить загрузку текста
                </button>
              ) : fullText === null && <p role="status">Загрузка текста…</p>}
              {fullText?.split(/\n+/).filter(Boolean).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </div>
          )}

          <div className="nf-actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Свернуть новость" : "Развернуть новость"}
            </button>
            <Link to={newsPath} className="btn btn-sm">
              Открыть страницу
            </Link>
            <button type="button" className="btn btn-sm" onClick={copyNewsLink}>
              {copyStatus === "copied" ? "Ссылка скопирована" : "Копировать ссылку"}
            </button>
            {isEditor && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onEdit(item)}
              >
                Редактировать
              </button>
            )}
            {isEditor && showVk && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onRepostVk(item.id)}
                title="Опубликовать в группе VK"
              >
                В VK
              </button>
            )}
          </div>
          {copyStatus === "manual" && (
            <label className="nf-copy-fallback">
              Скопируйте ссылку вручную
              <input ref={copyFallback} className="form-input" readOnly value={newsUrl} />
            </label>
          )}
        </div>
      </div>
    </article>
  );
}

/* ─── Feed pagination ────────────────────────────────────────────────────── */
function NewsPagination({ page, totalPages, totalItems, onPageChange }) {
  if (totalPages <= 1) return null;

  const pages = [];
  const addPage = (p) => pages.push(p);
  if (totalPages <= 7) {
    for (let p = 1; p <= totalPages; p++) addPage(p);
  } else {
    addPage(1);
    if (page > 3) pages.push("…");
    for (let p = Math.max(2, page - 1); p <= Math.min(totalPages - 1, page + 1); p++) {
      if (!pages.includes(p)) addPage(p);
    }
    if (page < totalPages - 2) pages.push("…");
    if (!pages.includes(totalPages)) addPage(totalPages);
  }

  return (
    <nav className="news-pagination" aria-label="Страницы ленты новостей">
      <button
        type="button"
        className="btn btn-sm"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      >
        ← Назад
      </button>
      <div className="news-pagination-pages">
        {pages.map((p, i) =>
          p === "…" ? (
            <span key={`ellipsis-${i}`} className="news-pagination-ellipsis">…</span>
          ) : (
            <button
              key={p}
              type="button"
              className={`news-pagination-page${p === page ? " news-pagination-page--active" : ""}`}
              onClick={() => onPageChange(p)}
              aria-current={p === page ? "page" : undefined}
            >
              {p}
            </button>
          )
        )}
      </div>
      <button
        type="button"
        className="btn btn-sm"
        disabled={page >= totalPages}
        onClick={() => onPageChange(page + 1)}
      >
        Вперёд →
      </button>
      <span className="news-pagination-info">
        {totalItems} новостей · стр. {page} из {totalPages}
      </span>
    </nav>
  );
}

/* ─── Main Page ─────────────────────────────────────────────────────────── */
export default function NewsPage() {
  const { isEditor, authHeader } = useAuth();
  const [feed, setFeed] = useState({ items: [], total: 0, page: 1 });
  const [loadError, setLoadError] = useState(false);
  const [version, setVersion] = useState(0);
  const [allTags, setAllTags] = useState([]);
  const [loading,    setLoading]    = useState(true);
  const [showForm,   setShowForm]   = useState(false);
  const [editingId,  setEditingId]  = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [selectedDate, setSelectedDate] = useState(null);
  const [page, setPage] = useState(1);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState(null);

  const [title,       setTitle]       = useState("");
  const [description, setDescription] = useState("");
  const [content,     setContent]     = useState("");
  const [tagsInput,   setTagsInput]   = useState("");
  const [images,      setImages]      = useState([]);
  const [previews,    setPreviews]    = useState([]);
  const [postToVk,    setPostToVk]    = useState(true);
  const [vkStatus,    setVkStatus]    = useState({ configured: false, enabled: false });

  useEffect(() => {
    if (!isEditor) return;
    fetchNewsVkStatus(authHeader)
      .then((s) => {
        setVkStatus(s || { configured: false });
        if (s?.configured && s?.enabled) setPostToVk(true);
        else setPostToVk(false);
      })
      .catch(() => setVkStatus({ configured: false, enabled: false }));
  }, [isEditor, authHeader]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(false);
    const timer = setTimeout(async () => {
      try {
        const data = await fetchNews({
          page, day: selectedDate, tag: activeTag, query: searchQuery.trim(), signal: controller.signal,
        });
        if (!controller.signal.aborted) setFeed(data);
      } catch {
        if (!controller.signal.aborted) setLoadError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, searchQuery ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [page, selectedDate, searchQuery, activeTag, version]);

  useEffect(() => {
    const controller = new AbortController();
    fetchNewsTags(controller.signal)
      .then((tags) => {
        if (!controller.signal.aborted) setAllTags(tags.sort((a, b) => a.localeCompare(b, "ru")));
      })
      .catch(() => {});
    return () => controller.abort();
  }, [version]);

  const selectDate = (day) => {
    setPage(1);
    setSelectedDate(day);
  };

  const selectTag = (tag) => {
    setPage(1);
    setActiveTag(tag);
  };

  const handleImagesChange = (e) => {
    const files = Array.from(e.target.files || []);
    setImages(files);
    setPreviews([]);
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = ev => setPreviews(prev => [...prev, ev.target.result]);
      reader.readAsDataURL(file);
    });
  };

  const removeImage = (i) => {
    setImages(prev => prev.filter((_, idx) => idx !== i));
    setPreviews(prev => prev.filter((_, idx) => idx !== i));
  };

  const resetForm = () => {
    setTitle("");
    setDescription("");
    setContent("");
    setTagsInput("");
    setImages([]);
    setPreviews([]);
    setEditingId(null);
    setShowForm(false);
    setPostToVk(Boolean(vkStatus.configured && vkStatus.enabled));
  };

  const startEdit = async (item) => {
    setSubmitting(true);
    try {
      item = await fetchNewsById(item.id);
    } catch (error) {
      alert("Не удалось загрузить новость: " + error.message);
      return;
    } finally {
      setSubmitting(false);
    }
    setEditingId(item.id);
    setTitle(item.title || "");
    setDescription(item.description || "");
    setContent(item.content || item.description || "");
    setTagsInput((item.tags || []).join(", "));
    setImages([]);
    setPreviews([]);
    setPostToVk(false);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    setSubmitting(true);
    try {
      let saved;
      if (editingId) {
        saved = await updateNews(
          editingId,
          {
            title: title.trim(),
            description: description.trim(),
            content: content.trim(),
            tags: tagsInput,
            images,
            postToVk: Boolean(postToVk && vkStatus.configured),
          },
          authHeader,
        );
      } else {
        saved = await createNews(
          {
            title: title.trim(),
            description: description.trim(),
            content: content.trim(),
            tags: tagsInput,
            images,
            postToVk: Boolean(postToVk && vkStatus.configured),
          },
          authHeader,
        );
      }
      if (saved?.vk?.ok && saved.vk.wall_url) {
        const mode = saved.vk.attachment_mode || "?";
        const n = saved.vk.attachments ?? 0;
        alert(
          `Новость сохранена.\nОпубликовано в VK:\n${saved.vk.wall_url}\n\nВложения: ${n} (режим: ${mode})\nphotos = обычные фото, docs = картинки-документы, share_page = ссылка с превью изображения.`
        );
      } else if (postToVk && vkStatus.configured && saved?.vk && !saved.vk.ok && !saved.vk.skipped) {
        alert(`Новость сохранена на сайте, но пост в VK не удался:\n${saved.vk.error || "ошибка"}`);
      }
      resetForm();
      setVersion((value) => value + 1);
    } catch (err) {
      alert("Ошибка: " + (err?.message || err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRepostVk = async (id) => {
    if (!confirm("Опубликовать эту новость в группе VK?")) return;
    try {
      const res = await repostNewsToVk(id, authHeader);
      alert(res?.wall_url ? `Опубликовано:\n${res.wall_url}` : "Опубликовано в VK");
    } catch (err) {
      alert("Не удалось опубликовать в VK: " + (err?.message || err));
    }
  };

  const handleDelete = async (id) => {
    if (!confirm("Удалить эту новость?")) return;
    try {
      await deleteNews(id, authHeader);
      setVersion((value) => value + 1);
    } catch (error) {
      alert("Не удалось удалить новость: " + error.message);
    }
  };

  const totalPages = Math.max(1, Math.ceil(feed.total / NEWS_PAGE_SIZE));

  const goToPage = (next) => {
    const p = Math.min(totalPages, Math.max(1, next));
    setPage(p);
    document.querySelector(".news-feed-col")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <div className="app-body news-page-body">
      <SpaceBackground />

      <GuideBanner id="news-intro-v2" icon={null}>
        <strong>Новости проекта.</strong> Обновления наземной станции, запуски спутников
        и активности образовательной программы. Анонсы смен и мероприятий также публикуем
        в сообществе VK{" "}
        <a href="https://vk.ru/kaoiii" target="_blank" rel="noopener noreferrer">
          vk.ru/kaoiii
        </a>
        {" — "}вступайте, чтобы ничего не пропустить. Нажмите на дату в календаре, чтобы
        отфильтровать новости за этот день.
      </GuideBanner>

      <section className="project-about" aria-label="О проекте">
        <div className="project-about-grid">
          <div className="project-about-main">
            <p className="project-about-eyebrow">PolySpace · ИЭиТ СПбПУ</p>
            <h2 className="project-about-title">Куда вы попали</h2>
            <p className="project-about-text">
              Площадка наземной станции Политеха: новости и материалы проекта{" "}
              <strong>Space-π</strong>, работа со школьниками, конкурсы «Дежурный по планете»
              и спутники серии <strong>Polytech Universe</strong>. Здесь следят за орбитой,
              данными и образовательными сменами Института электроники и телекоммуникаций.
            </p>
          </div>
          <ul className="project-about-points">
            <li>
              <span>Space-π</span>
              Федеральный образовательный проект по космическим технологиям
            </li>
            <li>
              <span>ИЭиТ</span>
              Институт электроники и телекоммуникаций СПбПУ
            </li>
            <li>
              <span>Школьники</span>
              Конкурсы, экскурсии и смены «Дежурный по планете»
            </li>
            <li>
              <span>Спутники</span>
              Группировка Polytech Universe и наземный приём данных
            </li>
          </ul>
        </div>
      </section>

      {/* ── Top row: title + add button ── */}
      <div className="news-header-row" id="news-feed-top">
        <div>
          <h1 className="page-title">Новости PolySpace</h1>
          <p className="page-subtitle">Последние события и обновления наземной станции</p>
        </div>
        {isEditor && (
          <button
            className="btn btn-primary"
            onClick={() => (showForm ? resetForm() : (resetForm(), setShowForm(true)))}
          >
            {showForm ? "Отмена" : "+ Добавить новость"}
          </button>
        )}
      </div>

      <div className="news-filters">
        <label className="news-search">
          <span className="news-search-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            className="form-input news-search-input"
            placeholder="Поиск по новостям…"
            value={searchQuery}
            onChange={(e) => { setPage(1); setSearchQuery(e.target.value); }}
            maxLength={160}
          />
        </label>
        {allTags.length > 0 && (
          <div className="news-tag-row" role="list">
            <button
              type="button"
              className={`news-tag${activeTag == null ? " news-tag--active" : ""}`}
              onClick={() => selectTag(null)}
            >
              Все
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className={`news-tag${activeTag === tag ? " news-tag--active" : ""}`}
                onClick={() => selectTag(activeTag === tag ? null : tag)}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ── Add-news form ── */}
      {showForm && (
        <form className="news-form card" onSubmit={handleSubmit}>
          <h2 className="news-form-title">{editingId ? "Редактирование новости" : "Новая новость"}</h2>
          <div className="news-form-grid">
            <div className="news-form-fields">
              <label className="form-label">
                Заголовок *
                <input type="text" className="form-input" value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Заголовок новости" required />
              </label>
              <label className="form-label">
                Краткое описание *
                <textarea className="form-textarea" rows={2} value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Краткое описание для карточки" required />
              </label>
              <label className="form-label">
                Полный текст
                <textarea className="form-textarea" rows={5} value={content}
                  onChange={e => setContent(e.target.value)}
                  placeholder="Полный текст новости" />
              </label>
              <label className="form-label">
                Теги (через запятую)
                <input
                  type="text"
                  className="form-input"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="Space-π, Конкурс, ИЭиТ"
                />
              </label>
              {vkStatus.configured ? (
                <label className="artek-consent" style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={postToVk}
                    onChange={(e) => setPostToVk(e.target.checked)}
                  />
                  <span>
                    {editingId
                      ? "Также опубликовать в группе VK (kaoiii)"
                      : "Опубликовать в группе VK (kaoiii)"}
                  </span>
                </label>
              ) : (
                <p className="artek-muted" style={{ marginTop: 8 }}>
                  Кросс-пост в VK не настроен: задайте VK_ACCESS_TOKEN на сервере.
                </p>
              )}
            </div>

            <div className="news-form-image-col">
              <label className="form-label">
                {editingId ? "Новые фотографии (необязательно)" : "Фотографии"}
              </label>
              <label className="image-upload-area image-upload-area--multi">
                <div className="image-upload-placeholder">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M8 5l1-2h6l1 2"/>
                  </svg>
                  <span>{images.length > 0 ? "Добавить ещё" : "Нажмите для выбора"}</span>
                  {images.length > 0 && <span className="image-upload-count">{images.length} фото</span>}
                </div>
                <input type="file" accept="image/*" multiple onChange={handleImagesChange} style={{ display: "none" }} />
              </label>
              {previews.length > 0 && (
                <div className="image-previews-grid">
                  {previews.map((src, i) => (
                    <div key={i} className="image-preview-thumb">
                      <img src={src} alt={`Preview ${i+1}`} />
                      <button type="button" className="image-preview-remove" onClick={() => removeImage(i)}>×</button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
            <button type="submit" className="btn btn-success"
              disabled={submitting || !title.trim() || !description.trim()}>
              {submitting ? "Сохранение..." : editingId ? "Сохранить изменения" : "Опубликовать"}
            </button>
            <button type="button" className="btn" onClick={resetForm}>Отмена</button>
          </div>
        </form>
      )}

      {/* ── Main two-column layout ── */}
      <div className="news-layout">
        {/* Left: feed */}
        <div className="news-feed-col">
          {loading ? (
            <div style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>
              <span className="spinner" style={{ width: 24, height: 24 }} /> Загрузка…
            </div>
          ) : loadError ? (
            <div className="card" role="alert">
              Не удалось загрузить новости.{" "}
              <button className="btn btn-sm" onClick={() => setVersion((value) => value + 1)}>Повторить</button>
            </div>
          ) : feed.total === 0 ? (
            <div style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>
              {selectedDate
                ? `Новостей за ${selectedDate} нет. `
                : searchQuery || activeTag ? "По вашему запросу ничего не найдено." : "Новостей пока нет."}
              {selectedDate && (
                <button className="btn btn-sm" style={{ marginLeft: 8 }} onClick={() => selectDate(null)}>
                  Показать все
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="news-feed">
                {feed.items.map((item) => (
                  <NewsFeedCard
                    key={`${item.id}:${version}`}
                    item={item}
                    isEditor={isEditor}
                    onDelete={handleDelete}
                    onEdit={startEdit}
                    onRepostVk={handleRepostVk}
                    showVk={Boolean(vkStatus.configured && vkStatus.enabled)}
                  />
                ))}
              </div>
              <NewsPagination
                page={feed.page}
                totalPages={totalPages}
                totalItems={feed.total}
                onPageChange={goToPage}
              />
            </>
          )}
        </div>

        {/* Right: calendar (sticky) */}
        <div className="news-calendar-col">
          <NewsCalendar
            version={version}
            selectedDate={selectedDate}
            onSelectDate={selectDate}
          />
        </div>
      </div>
    </div>
  );
}
