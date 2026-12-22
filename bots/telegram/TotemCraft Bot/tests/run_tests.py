"""Запуск всех тестов бота. Каждый тест в своём процессе и своей временной папке.
Нужны библиотеки бота: pip install pyTelegramBotAPI requests schedule pytz
Запуск из папки бота: python tests/run_tests.py"""
import os
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = ['test_migration.py', 'test_scenarios.py', 'test_edge.py', 'test_auto.py', 'test_load.py', 'test_lang.py', 'test_ui.py', 'test_outbox.py', 'test_followup.py']
if os.path.exists(os.path.join(HERE, 'test_group_guard.py')):  # правил защиты группы в открытом репозитории нет
    TESTS.append('test_group_guard.py')

failed = []
with tempfile.TemporaryDirectory() as tmp:
    env = dict(os.environ, PYTHONIOENCODING='utf-8')

    def start(name):
        out = open(os.path.join(tmp, name + '.log'), 'w+', encoding='utf-8')
        return name, out, subprocess.Popen([sys.executable, os.path.join(HERE, name), os.path.join(tmp, name[:-3])],
                                           env=env, stdout=out, stderr=subprocess.STDOUT)

    def finish(name, out, proc):
        if proc.wait() != 0:
            failed.append(name)
        out.seek(0)
        print(f"\n########## {name}\n{out.read()}")
        out.close()

    # все сразу, а замер скорости последним и в одиночку, иначе соседи испортят цифры
    for running in [start(n) for n in TESTS if n != 'test_load.py']:
        finish(*running)
    finish(*start('test_load.py'))
print("\n##########", "ВСЕ ТЕСТЫ ПРОШЛИ" if not failed else f"УПАЛИ: {', '.join(failed)}")
sys.exit(1 if failed else 0)
