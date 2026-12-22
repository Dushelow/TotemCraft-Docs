"""Русские названия достижений и смертей для чата на карте. Нужен только при смене версии игры, на компьютере с клиентом:
   python make_words.py <26.3.jar> <папка assets клиента> <номер из assets/indexes>   -> words.json рядом"""
import json, os, re, sys, zipfile
jar, assets, index = sys.argv[1:4]
en = json.loads(zipfile.ZipFile(jar).read('assets/minecraft/lang/en_us.json'))
h = json.load(open(f'{assets}/indexes/{index}.json', encoding='utf8'))['objects']['minecraft/lang/ru_ru.json']['hash']
ru = json.load(open(f'{assets}/objects/{h[:2]}/{h}', encoding='utf8'))
pick = lambda rx: {en[k]: ru[k] for k in en if re.fullmatch(rx, k) and k in ru}
deaths = pick(r'death\.(attack|fell)\.[\w.]+')
deaths = {k: v for k, v in deaths.items() if k.startswith('%1$s') and '%' in v}
out = {'titles': pick(r'advancements\.[\w.]+\.title'), 'mobs': pick(r'entity\.minecraft\.\w+'), 'deaths': deaths}
json.dump(out, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'words.json'), 'w', encoding='utf8', newline='\n'), ensure_ascii=False, indent=0, sort_keys=True)
print({k: len(v) for k, v in out.items()})
