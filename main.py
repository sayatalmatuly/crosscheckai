"""Запуск всего прототипа одной командой: python main.py

Поднимает слежение за папкой projects/ (watch.py) и дашборд (Streamlit).
Остановка — Ctrl+C.
"""
import subprocess
import sys

if __name__ == "__main__":
    watcher = subprocess.Popen([sys.executable, "watch.py"])
    try:
        subprocess.run([sys.executable, "-m", "streamlit", "run", "dashboard.py"], check=False)
    except KeyboardInterrupt:
        pass
    finally:
        watcher.terminate()
