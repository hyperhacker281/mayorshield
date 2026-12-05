"""Create the configured application database and admin account, then serve."""
import os, subprocess, time
import psycopg2

url = os.environ["CIVSHIELD_DATABASE_URL"]            # postgresql+psycopg2://user:pw@db:5432/civshield
base = url.replace("postgresql+psycopg2://", "postgresql://").rsplit("/", 1)[0] + "/postgres"
for i in range(60):
    try:
        c = psycopg2.connect(base); c.autocommit = True
        cur = c.cursor(); cur.execute("select 1 from pg_database where datname='civshield'")
        if not cur.fetchone():
            cur.execute("create database civshield")
        c.close(); break
    except Exception as e:
        print("waiting for postgres:", e, flush=True); time.sleep(2)
if os.getenv("CIVSHIELD_ADMIN_EMAIL"):
    subprocess.run(["python", "-m", "civshield.seed", "admin"], check=True)
os.execvp("uvicorn", ["uvicorn", "civshield.main:app", "--host", "0.0.0.0", "--port", "8100", "--proxy-headers", "--forwarded-allow-ips", "*"])
