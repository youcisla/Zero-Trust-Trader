import math, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from bot.cross_asset_scan import momentum
from bot.news_scan import score
from bot.paper_bot import safety_check, cost_gate
from bot.strategies import ranked
sink=0.0
closes_list=[[100+math.sin(i/17+k)*10+i*0.01 for i in range(252)] for k in range(877)]
for _ in range(300):
    for c in closes_list: sink+=momentum(c)[2]
items=[{"title":f"Record profit growth surge but warning loss crash {i}"} for i in range(5000)]
for _ in range(300): sink+=score(items)[0]
rc={"token":{"mintAuthority":None,"freezeAuthority":None},"topHolders":[{"pct":5}]*5,"risks":[],"score":100}
for _ in range(200000): sink+=safety_check(rc)[0]
for _ in range(200000): sink+=cost_gate(6.0)[0]
for _ in range(20000):
    r=ranked(); sink+=r[0].get("score",1)
print("sink",sink)
