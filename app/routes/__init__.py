from app.routes import account, api, auth, errors, pages


def register(app):
    app.register_blueprint(pages.bp)
    app.register_blueprint(auth.bp)
    app.register_blueprint(api.bp)
    app.register_blueprint(account.bp)
    errors.register(app)
