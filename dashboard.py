"""Дашборд ГИПа. Запуск: streamlit run dashboard.py"""
import json
import os
from pathlib import Path

import streamlit as st

RESULTS = Path(os.environ.get("CROSSCHECK_RESULTS", "results.json"))
REFRESH = 3  # секунды

st.set_page_config(page_title="CrossCheck AI", page_icon="🏗️", layout="wide")
st.title("CrossCheck AI — дашборд ГИПа")
st.caption("Сверка чертежей КЖ с расчётом: сечение b×h и армирование колонн и балок")


def load():
    try:
        return json.loads(RESULTS.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


LEVEL_ICON = {"критично": "🔴 критично", "проверить": "🟡 проверить"}


@st.fragment(run_every=REFRESH)
def board():
    data = load()
    if not data:
        st.info("Пока нет результатов. Запустите `python watch.py` и положите чертёж в папку projects/<Проект>/.")

    issues_all = [i for r in data.values() for i in r["issues"]]
    crit_total = sum(i["level"] == "критично" for i in issues_all)

    c1, c2, c3, c4 = st.columns(4)
    c1.metric("Проектов", len({k.split("/")[0] for k in data}))
    c2.metric("Чертежей", len(data))
    c3.metric("Критичных ошибок", crit_total)
    c4.metric("Чертежей без ошибок", sum(not r["issues"] and not r.get("error") for r in data.values()))

    projects = {}
    for key, r in data.items():
        proj, _, drawing = key.partition("/")
        projects.setdefault(proj, []).append((drawing, r))

    for proj, drawings in projects.items():
        crit = sum(i["level"] == "критично" for _, r in drawings for i in r["issues"])
        total = sum(len(r["issues"]) for _, r in drawings)
        status = "🔴" if crit else ("🟡" if total else "🟢")
        st.subheader(f"{status} {proj.replace('_', ' ')}")
        for drawing, r in drawings:
            n = len(r["issues"])
            label = f"{drawing} — расхождений: {n} · проверено в {r['checked']}"
            with st.expander(label, expanded=n > 0 or bool(r.get("error"))):
                if r.get("error"):
                    st.warning(r["error"])
                elif r["issues"]:
                    rows = [
                        {"Элемент": i["element"], "Уровень": LEVEL_ICON.get(i["level"], i["level"]),
                         "Расхождение": i["message"], "Что исправить": i.get("fix", "")}
                        for i in sorted(r["issues"], key=lambda i: i["level"] != "критично")
                    ]
                    st.dataframe(rows, width="stretch", hide_index=True)
                else:
                    st.success("Расхождений с расчётом нет")

    st.caption(f"Страница обновляется каждые {REFRESH} секунды")


board()
