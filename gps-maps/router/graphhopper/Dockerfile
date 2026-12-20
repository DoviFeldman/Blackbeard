# GraphHopper routing server built from the official release jar on Maven Central.
FROM eclipse-temurin:21-jre
ARG GH_VERSION=11.0
WORKDIR /graphhopper
ADD https://repo1.maven.org/maven2/com/graphhopper/graphhopper-web/${GH_VERSION}/graphhopper-web-${GH_VERSION}.jar /graphhopper/graphhopper-web.jar
COPY config.yml /config/config.yml
COPY custom_models /config/custom_models
ENV JAVA_OPTS="-Xmx1g -Xms128m"
EXPOSE 8989
# First start imports the OSM extract and prepares the routing graph (minutes);
# later starts load /data/graph-cache in seconds.
CMD ["sh", "-c", "exec java $JAVA_OPTS -jar /graphhopper/graphhopper-web.jar server /config/config.yml"]
